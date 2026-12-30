import type { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { A, B, asUser, createTestDb } from './test-db'

type Receipt = { id: string; order_number: number; status: string; total: number }
type Item = { product_id: string; quantity: number; unit_price: number; note?: string }
type Sale = { id?: string; items?: Item[]; type?: string; table?: string | null; note?: string; method?: string | null; received?: number | null; terminal?: string | null }

const RICE = '00000000-0000-4000-8000-0000000000d1'
const JUICE = '00000000-0000-4000-8000-0000000000d2'
const TEA_OF_B = '00000000-0000-4000-8000-0000000000d3'
const TABLE = '00000000-0000-4000-8000-0000000000e1'
const TABLE_OF_B = '00000000-0000-4000-8000-0000000000e2'
const SALE = '00000000-0000-4000-8000-0000000000f1'
const PAYMENT = '00000000-0000-4000-8000-0000000000f2'
const OTHER_PAYMENT = '00000000-0000-4000-8000-0000000000f3'
const TERMINAL = '00000000-0000-4000-8000-0000000000f4'
const CASHIER = '00000000-0000-4000-8000-0000000000c1'
const WAITER = '00000000-0000-4000-8000-0000000000c2'
const DISABLED = '00000000-0000-4000-8000-0000000000c3'

const rice = (quantity = 1): Item => ({ product_id: RICE, quantity, unit_price: 2300 })
const juice = (quantity = 1): Item => ({ product_id: JUICE, quantity, unit_price: 800 })

let db: PGlite
beforeEach(async () => {
  db = await createTestDb()
  await db.exec(`
    update restaurants set enabled_payment_methods = '{CASH,WAAFI}';
    insert into categories (id, restaurant_id, name) values ('${A.restaurant}', '${A.restaurant}', 'Plats'), ('${B.restaurant}', '${B.restaurant}', 'Boissons');
    insert into products (id, restaurant_id, category_id, name, price) values
      ('${RICE}', '${A.restaurant}', '${A.restaurant}', 'Riz', 2300),
      ('${JUICE}', '${A.restaurant}', '${A.restaurant}', 'Jus', 800),
      ('${TEA_OF_B}', '${B.restaurant}', '${B.restaurant}', 'Thé', 200);
    insert into restaurant_tables (id, restaurant_id, name) values ('${TABLE}', '${A.restaurant}', 'Table 1'), ('${TABLE_OF_B}', '${B.restaurant}', 'Table B');
    insert into auth.users values ('${CASHIER}'), ('${WAITER}'), ('${DISABLED}');
    insert into profiles (user_id, restaurant_id, full_name, role, is_active) values
      ('${CASHIER}', '${A.restaurant}', 'Caissière', 'CASHIER', true),
      ('${WAITER}', '${A.restaurant}', 'Serveur', 'WAITER', true),
      ('${DISABLED}', '${A.restaurant}', 'Ancien gérant', 'OWNER', false);
    delete from orders;
  `)
})
afterEach(() => db.close())

/** Mêmes arguments nommés que l'appel de la caisse. Par défaut : un riz payé 3 000 en espèces. */
const sell = async (user: string | null, { id = SALE, items = [rice()], type = 'TAKEAWAY', table = null, note, method = 'CASH', received = 3000, terminal = null }: Sale = {}) => {
  const [row] = await asUser<{ sale: Receipt }>(db, user, `select create_order(
      p_order_id => $1, p_order_type => $2, p_items => $3, p_table_id => $4, p_note => $5, p_method => $6, p_received => $7, p_terminal_id => $8
    ) as sale`, [id, type, items, table, note ?? null, method, received, terminal])
  return row.sale
}
const sendToKitchen = (user: string, sale: Sale = {}) => sell(user, { type: 'DINE_IN', table: TABLE, method: null, received: null, ...sale })
const pay = async (user: string, { payment = PAYMENT, order = SALE, method = 'CASH', received = 3000 as number | null } = {}) =>
  (await asUser<{ sale: Receipt }>(db, user, 'select pay_order($1, $2, $3, $4) as sale', [payment, order, method, received]))[0].sale
const cancel = async (user: string, order = SALE) =>
  (await asUser<{ sale: Receipt }>(db, user, 'select cancel_order($1) as sale', [order]))[0].sale

const all = async (table: string) => (await db.query<Record<string, unknown>>(`select * from ${table}`)).rows
const count = async () => {
  const { rows: [row] } = await db.query<Record<'orders' | 'items' | 'payments', number>>(`select
    (select count(*)::int from orders) as orders, (select count(*)::int from order_items) as items, (select count(*)::int from payments) as payments`)
  return row
}
const NOTHING = { orders: 0, items: 0, payments: 0 }

describe('vente payée', () => {
  it('enregistre la commande, ses articles et son paiement, au nom du compte connecté', async () => {
    const sale = await sell(A.user, { items: [rice(2), { ...juice(), note: ' sans sucre ' }], note: ' vite ', received: 10000 })

    expect(sale).toMatchObject({ id: SALE, status: 'PAID', total: 5400 })
    expect(await all('orders')).toMatchObject([{
      id: SALE, order_number: sale.order_number, restaurant_id: A.restaurant, created_by: A.profile,
      status: 'PAID', subtotal: '5400', discount: '0', total: '5400', note: 'vite',
    }])
    expect(await all('order_items')).toMatchObject([
      { product_name: 'Riz', quantity: 2, unit_price: '2300', total: '4600', note: null },
      { product_name: 'Jus', quantity: 1, unit_price: '800', total: '800', note: 'sans sucre' },
    ])
    expect(await all('payments')).toMatchObject([{
      restaurant_id: A.restaurant, order_id: SALE, created_by: A.profile, method: 'CASH', status: 'PAID',
      amount: '5400', received_amount: '10000', change_amount: '4600',
    }])
  })

  it('un paiement électronique est toujours du montant exact', async () => {
    await sell(A.user, { method: 'WAAFI', received: 99999 })
    expect(await all('payments')).toMatchObject([{ method: 'WAAFI', amount: '2300', received_amount: '2300', change_amount: '0' }])
  })

  it('renvoyée après une coupure, elle rend la commande existante sans doublon', async () => {
    const first = await sell(A.user)
    expect(await sell(A.user)).toEqual(first)
    expect(await count()).toEqual({ orders: 1, items: 1, payments: 1 })
  })

  it('la confirme aussi si le prix a changé entre les deux envois', async () => {
    const first = await sell(A.user)
    await db.exec(`update products set price = 9999, is_available = false`)
    expect(await sell(A.user)).toEqual(first)
  })

  it('ne confirme jamais une autre vente sous le même identifiant', async () => {
    await sell(A.user)
    await expect(sell(A.user, { items: [rice(), juice()], received: 5000 })).rejects.toThrow('OPERATION_MISMATCH')
    expect(await count()).toEqual({ orders: 1, items: 1, payments: 1 })
  })

  it('ne confirme jamais comme payée une commande qui ne l’est pas', async () => {
    await sendToKitchen(A.user)
    await expect(sell(A.user)).rejects.toThrow('OPERATION_MISMATCH')
    expect(await count()).toEqual({ orders: 1, items: 1, payments: 0 })
  })
})

describe('tout ou rien : une vente refusée ne laisse aucune trace', () => {
  it.each<[string, Sale, string]>([
    ['un montant insuffisant', { received: 2000 }, 'INSUFFICIENT_AMOUNT'],
    ['un montant oublié', { received: null }, 'INSUFFICIENT_AMOUNT'],
    ['un mode de paiement désactivé', { method: 'DMONEY' }, 'PAYMENT_METHOD_DISABLED'],
    ['un prix différent du catalogue', { items: [{ ...rice(), unit_price: 1 }] }, 'PRICE_CHANGED'],
    ['un produit d’un autre restaurant', { items: [{ product_id: TEA_OF_B, quantity: 1, unit_price: 200 }] }, 'PRODUCT_UNAVAILABLE'],
    ['une table d’un autre restaurant', { type: 'DINE_IN', table: TABLE_OF_B }, 'TABLE_NOT_FOUND'],
    ['un panier vide', { items: [] }, 'INVALID_ORDER'],
    ['une quantité nulle', { items: [rice(), juice(0)] }, 'INVALID_ORDER'],
    ['une quantité négative', { items: [rice(3), juice(-1)] }, 'INVALID_ORDER'],
    ['un prix absent', { items: [rice(), { product_id: JUICE, quantity: 1 } as Item] }, 'INVALID_ORDER'],
  ])('%s', async (_, sale, error) => {
    await expect(sell(A.user, sale)).rejects.toThrow(error)
    expect(await count()).toEqual(NOTHING)
  })

  it('un produit épuisé, en le nommant', async () => {
    await db.exec(`update products set is_available = false where id = '${JUICE}'`)
    await expect(sell(A.user, { items: [rice(), juice()], received: 5000 })).rejects.toMatchObject({ message: 'PRODUCT_UNAVAILABLE', detail: 'Jus' })
    expect(await count()).toEqual(NOTHING)
  })

  it('une panne au moment du paiement annule aussi la commande', async () => {
    await db.exec(`
      create function panne() returns trigger language plpgsql as $$ begin raise exception 'panne'; end $$;
      create trigger panne before insert on payments for each row execute function panne();
    `)
    await expect(sell(A.user)).rejects.toThrow('panne')
    expect(await count()).toEqual(NOTHING)
  })
})

describe('commande en cuisine puis encaissée', () => {
  it('part en cuisine sans paiement, puis est payée une seule fois', async () => {
    expect(await sendToKitchen(A.user)).toMatchObject({ status: 'SENT_TO_KITCHEN', total: 2300 })
    expect(await count()).toEqual({ orders: 1, items: 1, payments: 0 })

    const paid = await pay(A.user)
    expect(paid).toMatchObject({ status: 'PAID' })
    // Même paiement renvoyé : confirmé.
    expect(await pay(A.user)).toEqual(paid)
    expect(await all('payments')).toMatchObject([{ id: PAYMENT, amount: '2300', received_amount: '3000', change_amount: '700' }])
  })

  it('renvoyer l’envoi en cuisine après l’encaissement ne recrée rien', async () => {
    await sendToKitchen(A.user)
    await pay(A.user)
    expect(await sendToKitchen(A.user)).toMatchObject({ id: SALE, status: 'PAID' })
    expect(await count()).toEqual({ orders: 1, items: 1, payments: 1 })
  })

  it('renvoyer l’envoi en cuisine d’une commande annulée entre-temps le signale, sans la rouvrir', async () => {
    await sendToKitchen(A.user)
    await cancel(CASHIER)
    await expect(sendToKitchen(A.user)).rejects.toThrow('ORDER_CANCELLED')
    expect(await all('orders')).toMatchObject([{ status: 'CANCELLED' }])
  })

  it('refuse le paiement d’une seconde caisse', async () => {
    await sendToKitchen(A.user)
    await pay(A.user)
    await expect(pay(CASHIER, { payment: OTHER_PAYMENT })).rejects.toThrow('ORDER_ALREADY_PAID')
    // Même identifiant, autre mode ou autre montant : ce n'est pas le même paiement.
    await expect(pay(A.user, { method: 'WAAFI' })).rejects.toThrow('ORDER_ALREADY_PAID')
    await expect(pay(A.user, { received: 5000 })).rejects.toThrow('ORDER_ALREADY_PAID')
    expect(await count()).toEqual({ orders: 1, items: 1, payments: 1 })
  })

  it('refuse d’encaisser une commande annulée, et d’annuler une commande payée', async () => {
    await sendToKitchen(A.user)
    expect(await cancel(A.user)).toMatchObject({ status: 'CANCELLED' })
    expect(await cancel(A.user)).toMatchObject({ status: 'CANCELLED' })
    await expect(pay(A.user)).rejects.toThrow('ORDER_CANCELLED')

    await sell(A.user, { id: PAYMENT })
    await expect(cancel(A.user, PAYMENT)).rejects.toThrow('ORDER_ALREADY_PAID')
    expect((await count()).payments).toBe(1)
  })

  it('même la base refuse un second paiement', async () => {
    await sell(A.user)
    await expect(db.query(`insert into payments (restaurant_id, order_id, amount, method) values ($1, $2, 2300, 'CASH')`, [A.restaurant, SALE]))
      .rejects.toThrow('payments_one_paid_per_order')
  })
})

describe('isolation et rôles', () => {
  it('un autre restaurant ne peut ni rejouer, ni payer, ni annuler une commande', async () => {
    await sendToKitchen(A.user)
    await expect(sell(B.user, { items: [{ product_id: TEA_OF_B, quantity: 1, unit_price: 200 }], received: 200 })).rejects.toThrow('NOT_ALLOWED')
    await expect(pay(B.user)).rejects.toThrow('ORDER_NOT_FOUND')
    await expect(cancel(B.user)).rejects.toThrow('ORDER_NOT_FOUND')
    expect(await all('orders')).toMatchObject([{ restaurant_id: A.restaurant, status: 'SENT_TO_KITCHEN' }])
  })

  it('un visiteur non connecté ou un compte désactivé ne vend rien et ne lit rien', async () => {
    await expect(sell(null)).rejects.toThrow('permission denied for function create_order')
    await expect(sell(DISABLED)).rejects.toThrow('NOT_ALLOWED')
    await sell(A.user)
    for (const table of ['orders', 'order_items', 'payments', 'restaurant_tables', 'terminals']) {
      expect(await asUser(db, DISABLED, `select * from ${table}`)).toEqual([])
    }
  })

  it('le caissier vend, encaisse et annule', async () => {
    await sell(CASHIER)
    await sendToKitchen(CASHIER, { id: PAYMENT })
    await pay(CASHIER, { order: PAYMENT })
    await sendToKitchen(CASHIER, { id: OTHER_PAYMENT })
    await cancel(CASHIER, OTHER_PAYMENT)
    expect(await count()).toMatchObject({ orders: 3, payments: 2 })
  })

  it('le serveur envoie en cuisine mais n’encaisse et n’annule pas', async () => {
    await sendToKitchen(WAITER)
    await expect(sell(WAITER, { id: PAYMENT })).rejects.toThrow('NOT_ALLOWED')
    await expect(pay(WAITER)).rejects.toThrow('NOT_ALLOWED')
    await expect(cancel(WAITER)).rejects.toThrow('NOT_ALLOWED')
    expect(await count()).toEqual({ orders: 1, items: 1, payments: 0 })
  })

  it.each([['caissier', CASHIER], ['serveur', WAITER]])('seul le gérant modifie le catalogue et les réglages (%s)', async (_, user) => {
    const changed = (sql: string, who = user) => asUser(db, who, sql)
    const updates = [
      `update products set price = 1 where id = '${RICE}' returning id`,
      `update categories set name = 'x' where restaurant_id = '${A.restaurant}' returning id`,
      `update restaurant_tables set name = 'x' where id = '${TABLE}' returning id`,
      `update restaurants set name = 'x' where id = '${A.restaurant}' returning id`,
    ]
    for (const sql of updates) {
      expect(await changed(sql)).toEqual([])
      expect(await changed(sql, A.user)).toHaveLength(1)
    }
    await expect(changed(`insert into products (restaurant_id, category_id, name, price) values ('${A.restaurant}', '${A.restaurant}', 'x', 1)`)).rejects.toThrow(/row-level security/)
    // Personne ne change son propre rôle.
    await expect(changed(`update profiles set role = 'OWNER'`)).rejects.toThrow('permission denied')
  })

  it('sorties de caisse : en son nom, pas par le serveur, supprimées par le gérant seul', async () => {
    const [{ id: cashierProfile }] = (await db.query<{ id: string }>(`select id from profiles where user_id = '${CASHIER}'`)).rows
    const [{ id: waiterProfile }] = (await db.query<{ id: string }>(`select id from profiles where user_id = '${WAITER}'`)).rows
    const cashOut = (user: string, profile: string) => asUser(db, user, `insert into cash_movements (restaurant_id, amount, reason, created_by) values ($1, 500, 'pain', $2) returning id`, [A.restaurant, profile])
    expect(await cashOut(CASHIER, cashierProfile)).toHaveLength(1)
    await expect(cashOut(CASHIER, A.profile)).rejects.toThrow(/row-level security/)
    await expect(cashOut(WAITER, waiterProfile)).rejects.toThrow(/row-level security/)

    expect(await asUser(db, CASHIER, 'delete from cash_movements returning id')).toEqual([])
    expect(await asUser(db, A.user, 'delete from cash_movements returning id')).toHaveLength(1)
  })

  it('les ventes et paiements ne se modifient plus directement, même par le gérant', async () => {
    await sell(A.user)
    for (const sql of [
      `insert into orders (restaurant_id, total) values ('${A.restaurant}', 1)`,
      `update orders set status = 'CANCELLED'`,
      `update payments set amount = 1`,
      `delete from payments`,
      `delete from order_items`,
      `delete from orders`,
    ]) await expect(asUser(db, A.user, sql)).rejects.toThrow('permission denied')
  })

  it('les fonctions internes ne sont pas appelables depuis l’extérieur', async () => {
    const { rows } = await db.query<{ name: string }>(`select proname as name from pg_proc
      where pronamespace = 'public'::regnamespace and has_function_privilege('authenticated', oid, 'execute') order by 1`)
    expect(rows.map(({ name }) => name)).toEqual([
      'cancel_order', 'create_order', 'create_restaurant', 'get_my_restaurant_id', 'handle_updated_at', 'my_restaurant_id_as', 'pay_order', 'register_terminal',
      'review_sync_operation', 'sync_sale',
    ])
    const open = await db.query(`select proname from pg_proc
      where pronamespace = 'public'::regnamespace and prosecdef and has_function_privilege('anon', oid, 'execute')`)
    expect(open.rows).toEqual([])
  })
})

describe('terminaux', () => {
  const register = async (user: string, id: string) => (await asUser<{ number: number }>(db, user, 'select register_terminal($1) as number', [id]))[0].number

  it('chaque caisse reçoit son numéro, propre au restaurant, et le garde', async () => {
    expect(await register(A.user, TERMINAL)).toBe(1)
    expect(await register(WAITER, PAYMENT)).toBe(2)
    expect(await register(CASHIER, TERMINAL)).toBe(1)
    expect(await register(B.user, OTHER_PAYMENT)).toBe(1)
    await expect(register(B.user, TERMINAL)).rejects.toThrow('terminals_pkey')
    expect(await asUser(db, B.user, 'select id from terminals')).toEqual([{ id: OTHER_PAYMENT }])
  })

  it('la vente retient sa caisse, et passe même si celle-ci est inconnue', async () => {
    await register(A.user, TERMINAL)
    await register(B.user, OTHER_PAYMENT)
    await sell(A.user, { terminal: TERMINAL })
    await sell(A.user, { id: PAYMENT, terminal: OTHER_PAYMENT })
    const { rows } = await db.query(`select o.id, o.terminal_id, p.terminal_id as paid_on from orders o join payments p on p.order_id = o.id order by o.order_number`)
    expect(rows).toEqual([{ id: SALE, terminal_id: TERMINAL, paid_on: TERMINAL }, { id: PAYMENT, terminal_id: null, paid_on: null }])
  })

  it('un paiement ne peut pas être attribué à la caisse d’un autre restaurant', async () => {
    await register(B.user, TERMINAL)
    await sendToKitchen(A.user)
    await asUser(db, A.user, `select pay_order($1, $2, 'CASH', 3000, $3)`, [PAYMENT, SALE, TERMINAL])
    expect(await all('payments')).toMatchObject([{ id: PAYMENT, terminal_id: null }])
  })
})

describe('images', () => {
  const upload = (user: string | null, name: string) => asUser(db, user, `insert into storage.objects (bucket_id, name) values ('restaurant_assets', $1) returning name`, [name])

  it('le gérant gère le dossier de son restaurant et lui seul', async () => {
    const mine = `${A.restaurant}/products/riz.jpg`
    expect(await upload(A.user, mine)).toEqual([{ name: mine }])
    await expect(upload(A.user, `${B.restaurant}/logo.jpg`)).rejects.toThrow(/row-level security/)
    await expect(upload(CASHIER, `${A.restaurant}/logo.jpg`)).rejects.toThrow(/row-level security/)
    await expect(upload(null, `${A.restaurant}/logo.jpg`)).rejects.toThrow(/row-level security/)

    for (const user of [B.user, CASHIER]) {
      expect(await asUser(db, user, `update storage.objects set name = 'volé' returning id`)).toEqual([])
      expect(await asUser(db, user, 'delete from storage.objects returning id')).toEqual([])
    }
    // Déplacer une image vers le dossier d'un autre restaurant est refusé aussi.
    await expect(asUser(db, A.user, 'update storage.objects set name = $1', [`${B.restaurant}/logo.jpg`])).rejects.toThrow(/row-level security/)
    expect(await asUser(db, null, 'select name from storage.objects')).toEqual([{ name: mine }])
    expect(await asUser(db, A.user, 'delete from storage.objects returning name')).toEqual([{ name: mine }])
  })
})
