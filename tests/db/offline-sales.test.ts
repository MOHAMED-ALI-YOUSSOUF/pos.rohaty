import type { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { A, B, asUser, createTestDb } from './test-db'

/** Réception des ventes faites hors connexion : jamais de doublon, rien de perdu, rien d'écrasé. */

type Receipt = { id: string; order_number: number; status: string; total: number; issues: { code: string; detail: string | null }[] }
type Item = { product_id: string; name: string; quantity: number; unit_price: number; note?: string }
type Order = { order_type: string; table_id: string | null; note: string | null; items: Item[] }
type Operation = {
  id?: string; restaurant?: string; seller?: string; order?: string; age?: number | null
  content?: Order | null; received?: number | null; method?: string | null; number?: string | null; terminal?: string | null
}

const uuid = (suffix: string) => `00000000-0000-4000-8000-0000000000${suffix}`
const [RICE, JUICE, TEA_OF_B] = [uuid('d1'), uuid('d2'), uuid('d3')]
const [TABLE, TABLE_OF_B] = [uuid('e1'), uuid('e2')]
const [ORDER, PAYMENT, OTHER_PAYMENT, TERMINAL] = [uuid('f1'), uuid('f2'), uuid('f3'), uuid('f4')]
const [CASHIER, WAITER, CASHIER_PROFILE] = [uuid('c1'), uuid('c2'), uuid('c3')]

const rice = (quantity = 1): Item => ({ product_id: RICE, name: 'Riz', quantity, unit_price: 2300 })
const juice = (quantity = 1): Item => ({ product_id: JUICE, name: 'Jus', quantity, unit_price: 800 })
const content = (over: Partial<Order> = {}): Order => ({ order_type: 'TAKEAWAY', table_id: null, note: null, items: [rice()], ...over })

let db: PGlite
const prepare = async (stage?: 'transition' | 'final') => {
  db = await createTestDb(stage)
  await db.exec(`
    insert into categories (id, restaurant_id, name) values ('${A.restaurant}', '${A.restaurant}', 'Plats'), ('${B.restaurant}', '${B.restaurant}', 'Boissons');
    insert into products (id, restaurant_id, category_id, name, price) values
      ('${RICE}', '${A.restaurant}', '${A.restaurant}', 'Riz', 2300),
      ('${JUICE}', '${A.restaurant}', '${A.restaurant}', 'Jus', 800),
      ('${TEA_OF_B}', '${B.restaurant}', '${B.restaurant}', 'Thé', 200);
    insert into restaurant_tables (id, restaurant_id, name) values ('${TABLE}', '${A.restaurant}', 'Table 1'), ('${TABLE_OF_B}', '${B.restaurant}', 'Table B');
    insert into auth.users values ('${CASHIER}'), ('${WAITER}');
    insert into profiles (id, user_id, restaurant_id, full_name, role) values
      ('${CASHIER_PROFILE}', '${CASHIER}', '${A.restaurant}', 'Caissière', 'CASHIER'),
      (default, '${WAITER}', '${A.restaurant}', 'Serveur', 'WAITER');
    insert into terminals (id, restaurant_id, number) values ('${TERMINAL}', '${A.restaurant}', 1);
    delete from orders;
  `)
}
beforeEach(() => prepare())
afterEach(() => db.close())

/** Par défaut : un riz payé 3 000 en espèces il y a une heure, envoyé par le gérant. */
const send = async (user: string | null, operation: Operation = {}) => {
  const { id = ORDER, restaurant = A.restaurant, seller = CASHIER_PROFILE, order = ORDER, age = 3600, content: body = content(), received = 3000, method = received === null ? null : 'CASH', number = 'C1-001', terminal = TERMINAL } = operation
  const [row] = await asUser<{ sale: Receipt }>(db, user, `select sync_sale(
      p_operation_id => $1, p_restaurant_id => $2, p_seller_id => $3, p_order_id => $4, p_age_seconds => $5,
      p_order => $6, p_received => $7, p_offline_number => $8, p_terminal_id => $9, p_method => $10
    ) as sale`, [id, restaurant, seller, order, age, body, received, number, terminal, method])
  return row.sale
}
const sendToKitchen = (user: string, over: Operation = {}) => send(user, { received: null, ...over })
const sendPayment = (user: string, over: Operation = {}) => send(user, { id: PAYMENT, content: null, number: null, ...over })
const codes = ({ issues }: Receipt) => issues.map(({ code }) => code)

const all = async (table: string) => (await db.query<Record<string, unknown>>(`select * from ${table}`)).rows
const count = async () => (await db.query<Record<string, number>>(`select
  (select count(*)::int from orders) as orders, (select count(*)::int from order_items) as items,
  (select count(*)::int from payments) as payments, (select count(*)::int from sync_operations) as journal`)).rows[0]
const minutesAgo = async (table: string, column: string) =>
  (await db.query<{ minutes: number }>(`select round(extract(epoch from now() - ${column}) / 60)::int as minutes from ${table}`)).rows.map(({ minutes }) => minutes)

const NOTHING = { orders: 0, items: 0, payments: 0, journal: 0 }
const ONE_SALE = { orders: 1, items: 1, payments: 1, journal: 1 }

describe.each(['transition', 'final'] as const)('vente hors connexion reçue (%s)', (stage) => {
  beforeEach(async () => { await db.close(); await prepare(stage) })

  it('est enregistrée à son heure, au nom de son vendeur, avec son numéro provisoire', async () => {
    const sale = await send(A.user, { content: content({ note: ' vite ', items: [rice(2), { ...juice(), note: ' sans sucre ' }] }), received: 10000 })

    expect(sale).toMatchObject({ id: ORDER, status: 'PAID', total: 5400, issues: [] })
    expect(await all('orders')).toMatchObject([{
      id: ORDER, order_number: sale.order_number, restaurant_id: A.restaurant, created_by: CASHIER_PROFILE, terminal_id: TERMINAL,
      status: 'PAID', subtotal: '5400', total: '5400', note: 'vite', offline_number: 'C1-001',
    }])
    expect(await all('order_items')).toMatchObject([
      { product_id: RICE, product_name: 'Riz', quantity: 2, unit_price: '2300', total: '4600', note: null },
      { product_id: JUICE, product_name: 'Jus', quantity: 1, unit_price: '800', total: '800', note: 'sans sucre' },
    ])
    expect(await all('payments')).toMatchObject([{
      restaurant_id: A.restaurant, order_id: ORDER, created_by: CASHIER_PROFILE, terminal_id: TERMINAL,
      method: 'CASH', status: 'PAID', amount: '5400', received_amount: '10000', change_amount: '4600',
    }])
    expect(await all('sync_operations')).toMatchObject([{
      id: ORDER, restaurant_id: A.restaurant, order_id: ORDER, terminal_id: TERMINAL, seller_id: CASHIER_PROFILE, synced_by: A.profile,
      offline_number: 'C1-001', method: 'CASH', received_amount: '10000', issues: [], needs_review: false,
    }])
    for (const table of ['orders', 'payments']) expect(await minutesAgo(table, 'created_at')).toEqual([60])
    expect(await minutesAgo('sync_operations', 'sold_at')).toEqual([60])
    expect(await minutesAgo('orders', 'synced_at')).toEqual([0])
  })

  it('renvoyée après une réponse perdue, elle n’est comptée qu’une fois', async () => {
    const first = await send(A.user)
    expect(await send(A.user, { age: 7200 })).toEqual(first)
    expect(await send(CASHIER)).toEqual(first)
    expect(await count()).toEqual(ONE_SALE)
    expect(await minutesAgo('orders', 'created_at')).toEqual([60])
  })
})

describe('commande en cuisine puis encaissée hors connexion', () => {
  it('les deux opérations arrivent l’une après l’autre, chacune à son heure', async () => {
    expect(await sendToKitchen(WAITER, { age: 3600, content: content({ order_type: 'DINE_IN', table_id: TABLE }) })).toMatchObject({ status: 'SENT_TO_KITCHEN' })
    expect(await sendPayment(CASHIER, { age: 600 })).toMatchObject({ status: 'PAID', issues: [] })
    expect(await sendPayment(CASHIER, { age: 900 })).toMatchObject({ status: 'PAID', issues: [] })

    expect(await count()).toEqual({ orders: 1, items: 1, payments: 1, journal: 2 })
    expect(await all('orders')).toMatchObject([{ table_id: TABLE, order_type: 'DINE_IN', status: 'PAID' }])
    expect(await all('payments')).toMatchObject([{ id: PAYMENT, amount: '2300', received_amount: '3000', change_amount: '700' }])
    expect(await minutesAgo('payments', 'created_at')).toEqual([10])
  })

  it('un paiement arrivé avant sa commande attend, sans rien enregistrer', async () => {
    await expect(sendPayment(CASHIER)).rejects.toThrow('ORDER_NOT_FOUND')
    expect(await count()).toEqual(NOTHING)
  })
})

describe('paiement électronique constaté par le vendeur', () => {
  it.each(['DMONEY', 'WAAFI', 'CAC_PAY', 'SABA_PAY', 'DAHABPLUS', 'EXIM_PAY', 'CARD', 'OTHER'])('%s : payé en totalité, sans rendu, une seule fois', async (method) => {
    const first = await send(CASHIER, { method, received: 2300 })
    expect(first).toMatchObject({ status: 'PAID', issues: [] })
    expect(await send(CASHIER, { method, received: 2300, age: 7200 })).toEqual(first)
    expect(await count()).toEqual(ONE_SALE)
    expect(await all('payments')).toMatchObject([{ method, amount: '2300', received_amount: '2300', change_amount: '0' }])
    expect(await all('sync_operations')).toMatchObject([{ method, received_amount: '2300', needs_review: false }])
  })

  it('le montant vient de la commande, jamais de la caisse', async () => {
    await sendToKitchen(WAITER)
    for (const received of [null, 5, 999_999]) await sendPayment(CASHIER, { method: 'WAAFI', received })
    expect(await all('payments')).toMatchObject([{ id: PAYMENT, method: 'WAAFI', amount: '2300', received_amount: '2300', change_amount: '0' }])
  })

  it('commande payée ailleurs, même par le même moyen : signalé, rien n’est écrasé', async () => {
    await sendToKitchen(CASHIER)
    await asUser(db, A.user, `select pay_order($1, $2, 'WAAFI')`, [OTHER_PAYMENT, ORDER])
    expect(codes(await sendPayment(CASHIER, { method: 'WAAFI', received: 2300 }))).toEqual(['ORDER_ALREADY_PAID'])
    expect(await all('payments')).toMatchObject([{ id: OTHER_PAYMENT, method: 'WAAFI' }])
    expect((await all('sync_operations')).filter(({ needs_review }) => needs_review)).toMatchObject([{ id: PAYMENT, method: 'WAAFI', received_amount: '2300' }])
  })

  it('le même envoi ne change jamais de moyen de paiement', async () => {
    await send(CASHIER, { method: 'WAAFI', received: 2300 })
    await expect(send(CASHIER, { method: 'DMONEY', received: 2300 })).rejects.toThrow('OPERATION_MISMATCH')
    await expect(send(CASHIER, { method: 'CASH', received: 2300 })).rejects.toThrow('OPERATION_MISMATCH')
    expect(await all('payments')).toMatchObject([{ method: 'WAAFI' }])
  })

  it('un serveur ne peut pas plus l’envoyer que des espèces', async () => {
    await expect(send(WAITER, { method: 'WAAFI', received: null })).rejects.toThrow('NOT_ALLOWED')
    expect(await count()).toEqual(NOTHING)
  })
})

it('une caisse pas encore mise à jour envoie ses espèces sans dire le mode', async () => {
  const [{ sale }] = await asUser<{ sale: Receipt }>(db, CASHIER, `select sync_sale(
    p_operation_id => $1, p_restaurant_id => $2, p_seller_id => $3, p_order_id => $1, p_age_seconds => 60, p_order => $4,
    p_received => 3000, p_offline_number => 'C1-001', p_terminal_id => $5) as sale`, [ORDER, A.restaurant, CASHIER_PROFILE, content(), TERMINAL])
  expect(sale).toMatchObject({ status: 'PAID', issues: [] })
  expect(await send(CASHIER)).toEqual(sale)
  expect(await all('payments')).toMatchObject([{ method: 'CASH', received_amount: '3000', change_amount: '700' }])
})

describe('envoi déjà commencé avant la coupure', () => {
  const sellOnline = (method: string | null, received: number | null = null) => asUser<{ sale: Receipt }>(db, CASHIER, `select create_order(
    p_order_id => $1, p_order_type => 'TAKEAWAY', p_items => $2, p_method => $3, p_received => $4) as sale`, [ORDER, [rice()], method, received])

  it('la vente en espèces était passée : elle est confirmée, sans second paiement', async () => {
    const [{ sale }] = await sellOnline('CASH', 3000)
    expect(await send(CASHIER)).toMatchObject({ order_number: sale.order_number, status: 'PAID', issues: [] })
    expect(await count()).toEqual(ONE_SALE)
  })

  it('la vente payée par Waafi était passée : elle est confirmée, sans second paiement', async () => {
    const [{ sale }] = await sellOnline('WAAFI')
    expect(await send(CASHIER, { method: 'WAAFI', received: 2300 })).toMatchObject({ order_number: sale.order_number, status: 'PAID', issues: [] })
    expect(await count()).toEqual(ONE_SALE)
  })

  it('le paiement électronique était passé et des espèces ont aussi été prises : signalé', async () => {
    await sellOnline('WAAFI')
    await sendToKitchen(CASHIER)
    expect(codes(await sendPayment(CASHIER))).toEqual(['ORDER_ALREADY_PAID'])
    expect(await all('payments')).toMatchObject([{ method: 'WAAFI' }])
  })

  it('l’encaissement d’une commande en attente était passé : confirmé sous le même identifiant', async () => {
    await sellOnline(null)
    await asUser(db, CASHIER, `select pay_order($1, $2, 'CASH', 5000)`, [PAYMENT, ORDER])
    expect(await sendPayment(CASHIER)).toMatchObject({ status: 'PAID', issues: [] })
    expect(await all('payments')).toMatchObject([{ id: PAYMENT, received_amount: '5000' }])
  })

  it('le premier envoi, retardé par le réseau, arrive après : rien n’est compté deux fois', async () => {
    const sale = await send(CASHIER)
    const [{ sale: late }] = await sellOnline('CASH', 3000)
    expect(late).toMatchObject({ order_number: sale.order_number, status: 'PAID' })
    expect(await count()).toEqual(ONE_SALE)
  })

  it('un paiement électronique retardé ne paie pas une commande gardée comme non payée', async () => {
    await sendToKitchen(CASHIER)
    await expect(sellOnline('WAAFI')).rejects.toThrow('OPERATION_MISMATCH')
    expect(await all('orders')).toMatchObject([{ status: 'SENT_TO_KITCHEN' }])
    expect(await count()).toMatchObject({ orders: 1, payments: 0 })
  })

  it('un autre contenu sous le même identifiant n’est jamais confirmé', async () => {
    await sellOnline('CASH', 3000)
    await expect(send(CASHIER, { content: content({ items: [juice()] }) })).rejects.toThrow('OPERATION_MISMATCH')
    expect((await all('sync_operations'))).toEqual([])
  })

  it('déjà reçue, puis renvoyée avec un autre montant ou un autre contenu : jamais confirmée', async () => {
    await sendToKitchen(CASHIER)
    await expect(send(CASHIER)).rejects.toThrow('OPERATION_MISMATCH')
    await expect(sendToKitchen(CASHIER, { content: content({ items: [juice()] }) })).rejects.toThrow('OPERATION_MISMATCH')
    expect(await count()).toEqual({ ...ONE_SALE, payments: 0 })
  })
})

describe('ce qui a changé pendant la coupure est signalé, jamais refusé', () => {
  it('prix modifié : le prix encaissé est gardé', async () => {
    await db.exec(`update products set price = 2500 where id = '${RICE}'`)
    expect(await send(CASHIER)).toMatchObject({ total: 2300, issues: [{ code: 'PRICE_CHANGED', detail: 'Riz (2300 au lieu de 2500)' }] })
    expect(await all('order_items')).toMatchObject([{ unit_price: '2300' }])
    expect(await all('sync_operations')).toMatchObject([{ needs_review: true }])
  })

  it('produit épuisé ou supprimé : la vente garde toutes ses lignes', async () => {
    await db.exec(`update products set is_available = false where id = '${RICE}'; delete from products where id = '${JUICE}'`)
    const sale = await send(CASHIER, { content: content({ items: [rice(), juice()] }), received: 5000 })
    expect(sale).toMatchObject({ total: 3100, issues: [{ code: 'PRODUCT_UNAVAILABLE', detail: 'Riz, Jus' }] })
    expect(await all('order_items')).toMatchObject([{ product_id: RICE, product_name: 'Riz' }, { product_id: null, product_name: 'Jus', total: '800' }])
  })

  it('table supprimée : la commande est gardée sans table', async () => {
    await db.exec(`delete from restaurant_tables where id = '${TABLE}'`)
    expect(codes(await sendToKitchen(CASHIER, { content: content({ order_type: 'DINE_IN', table_id: TABLE }) }))).toEqual(['TABLE_NOT_FOUND'])
    expect(await all('orders')).toMatchObject([{ table_id: null, status: 'SENT_TO_KITCHEN' }])
  })

  it('espèces désactivées depuis : l’argent reçu est quand même enregistré', async () => {
    await db.exec(`update restaurants set enabled_payment_methods = '{WAAFI}'`)
    expect(await send(CASHIER)).toMatchObject({ status: 'PAID', issues: [] })
  })

  it('compte du vendeur supprimé : la vente est au nom de celui qui l’envoie', async () => {
    await db.exec(`delete from profiles where id = '${CASHIER_PROFILE}'`)
    await send(A.user)
    expect(await all('orders')).toMatchObject([{ created_by: A.profile }])
  })

  it.each([['dans le futur', -7200], ['vieille de plusieurs années', 200_000_000], ['absente', null]])('heure de la caisse %s : enregistrée à l’heure de l’envoi', async (_, age) => {
    expect(codes(await send(CASHIER, { age }))).toEqual(['WRONG_CLOCK'])
    expect(await minutesAgo('orders', 'created_at')).toEqual([0])
  })

  it('commande payée ailleurs : rien n’est écrasé, les espèces sont à vérifier', async () => {
    await sendToKitchen(CASHIER)
    await asUser(db, A.user, `select pay_order($1, $2, 'WAAFI')`, [OTHER_PAYMENT, ORDER])
    const conflict = await sendPayment(CASHIER)
    expect(conflict).toMatchObject({ status: 'PAID', issues: [{ code: 'ORDER_ALREADY_PAID' }] })
    expect(await sendPayment(CASHIER)).toEqual(conflict)
    expect(await all('payments')).toMatchObject([{ id: OTHER_PAYMENT, method: 'WAAFI' }])
    expect((await all('sync_operations')).filter(({ needs_review }) => needs_review)).toMatchObject([{ id: PAYMENT, received_amount: '3000' }])
  })

  it('même montant en espèces pris sur deux caisses : signalé aussi', async () => {
    await sendToKitchen(CASHIER)
    await asUser(db, A.user, `select pay_order($1, $2, 'CASH', 3000)`, [OTHER_PAYMENT, ORDER])
    expect(codes(await sendPayment(CASHIER))).toEqual(['ORDER_ALREADY_PAID'])
  })

  it('vente renvoyée en entier alors qu’une autre caisse l’a encaissée : signalé, même pour le même montant', async () => {
    await sendToKitchen(CASHIER)
    await asUser(db, A.user, `select pay_order($1, $2, 'CASH', 3000)`, [OTHER_PAYMENT, ORDER])
    expect(await send(CASHIER, { id: PAYMENT })).toMatchObject({ status: 'PAID', issues: [{ code: 'ORDER_ALREADY_PAID' }] })
    expect(await all('payments')).toMatchObject([{ id: OTHER_PAYMENT }])
  })

  it('commande annulée ailleurs : elle le reste, les espèces sont à vérifier', async () => {
    await sendToKitchen(CASHIER)
    await asUser(db, A.user, 'select cancel_order($1)', [ORDER])
    expect(await sendPayment(CASHIER)).toMatchObject({ status: 'CANCELLED', issues: [{ code: 'ORDER_CANCELLED' }] })
    expect(await count()).toMatchObject({ orders: 1, payments: 0 })
  })
})

describe('isolation et rôles', () => {
  it('une vente ne va jamais dans un autre restaurant', async () => {
    // Caisse où un autre restaurant s'est connecté depuis.
    await expect(send(B.user)).rejects.toThrow('OTHER_RESTAURANT')
    // Appels falsifiés : vendeur, produit ou commande d'ailleurs.
    await expect(send(B.user, { restaurant: B.restaurant })).rejects.toThrow('OTHER_RESTAURANT')
    await expect(send(B.user, { restaurant: B.restaurant, seller: B.profile })).rejects.toThrow('OTHER_RESTAURANT')
    await expect(send(CASHIER, { content: content({ items: [{ product_id: TEA_OF_B, name: 'Thé', quantity: 1, unit_price: 200 }] }) })).rejects.toThrow('OTHER_RESTAURANT')
    expect(await count()).toEqual(NOTHING)

    await sendToKitchen(CASHIER)
    await expect(sendPayment(B.user, { restaurant: B.restaurant, seller: B.profile })).rejects.toThrow('OTHER_RESTAURANT')
    await expect(sendToKitchen(B.user, { restaurant: B.restaurant, seller: B.profile })).rejects.toThrow('OTHER_RESTAURANT')
    expect(await count()).toEqual({ orders: 1, items: 1, payments: 0, journal: 1 })
  })

  it('une table ou une caisse d’un autre restaurant n’est jamais retenue', async () => {
    await db.exec(`update terminals set restaurant_id = '${B.restaurant}'`)
    expect(codes(await sendToKitchen(CASHIER, { content: content({ table_id: TABLE_OF_B }) }))).toEqual(['TABLE_NOT_FOUND'])
    expect(await all('orders')).toMatchObject([{ table_id: null, terminal_id: null }])
  })

  it('un serveur envoie une commande, jamais un encaissement', async () => {
    await sendToKitchen(WAITER)
    await expect(sendPayment(WAITER)).rejects.toThrow('NOT_ALLOWED')
    await expect(send(WAITER, { id: OTHER_PAYMENT, order: OTHER_PAYMENT })).rejects.toThrow('NOT_ALLOWED')
    expect(await count()).toMatchObject({ orders: 1, payments: 0 })
  })

  it('ni un visiteur ni un compte désactivé n’envoient quoi que ce soit', async () => {
    await db.exec(`update profiles set is_active = false where user_id = '${CASHIER}'`)
    await expect(send(CASHIER)).rejects.toThrow('NOT_ALLOWED')
    await expect(send(null)).rejects.toThrow('permission denied for function sync_sale')
    expect(await count()).toEqual(NOTHING)
  })

  it.each<[string, Operation, string]>([
    ['un montant insuffisant', { received: 2000 }, 'INSUFFICIENT_AMOUNT'],
    ['des espèces sans montant', { method: 'CASH', received: null }, 'INSUFFICIENT_AMOUNT'],
    ['un panier vide', { content: content({ items: [] }) }, 'INVALID_ORDER'],
    ['des articles absents', { content: { order_type: 'TAKEAWAY' } as Order }, 'INVALID_ORDER'],
    ['une quantité négative', { content: content({ items: [rice(3), juice(-1)] }) }, 'INVALID_ORDER'],
    ['un prix négatif', { content: content({ items: [{ ...rice(), unit_price: -5 }] }) }, 'INVALID_ORDER'],
    ['une opération vide', { content: null, received: null }, 'INVALID_ORDER'],
  ])('%s ne laisse aucune trace', async (_, operation, error) => {
    await expect(send(CASHIER, operation)).rejects.toThrow(error)
    expect(await count()).toEqual(NOTHING)
  })
})

describe('journal et vérification par le gérant', () => {
  const review = async (user: string, id = ORDER) =>
    (await asUser<{ done: boolean }>(db, user, 'select review_sync_operation($1) as done', [id]))[0].done
  beforeEach(async () => {
    await db.exec(`update products set price = 2500 where id = '${RICE}'`)
    await send(CASHIER)
  })

  it('seul le gérant du restaurant marque une vente comme vérifiée', async () => {
    await expect(review(CASHIER)).rejects.toThrow('NOT_ALLOWED')
    expect(await review(B.user)).toBe(false)
    expect(await all('sync_operations')).toMatchObject([{ needs_review: true }])

    expect(await review(A.user)).toBe(true)
    expect(await review(A.user)).toBe(false)
    expect(await all('sync_operations')).toMatchObject([{ needs_review: false, reviewed_by: A.profile, issues: [{ code: 'PRICE_CHANGED' }] }])
  })

  it('le journal est lu par le restaurant seul et modifié par personne', async () => {
    expect(await asUser(db, CASHIER, 'select id from sync_operations')).toEqual([{ id: ORDER }])
    expect(await asUser(db, B.user, 'select id from sync_operations')).toEqual([])
    await expect(asUser(db, null, 'select id from sync_operations')).rejects.toThrow('permission denied')
    for (const sql of ['update sync_operations set needs_review = false', 'delete from sync_operations', `insert into sync_operations (id, restaurant_id, order_id, sold_at) values ('${PAYMENT}', '${A.restaurant}', '${ORDER}', now())`]) {
      await expect(asUser(db, A.user, sql)).rejects.toThrow('permission denied')
    }
  })
})
