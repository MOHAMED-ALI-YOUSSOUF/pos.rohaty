import type { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { A, asUser, createTestDb } from './test-db'

/** Remises : le total est toujours juste, le plafond du caissier est tenu par le serveur. */

type Receipt = { status: string; total: number; issues?: { code: string; detail: string | null }[] }

const uuid = (suffix: string) => `00000000-0000-4000-8000-0000000000${suffix}`
const [RICE, ORDER, PAYMENT, OTHER_PAYMENT] = [uuid('d1'), uuid('f1'), uuid('f2'), uuid('f3')]
const [CASHIER, WAITER, CASHIER_PROFILE, WAITER_PROFILE] = [uuid('c1'), uuid('c2'), uuid('c3'), uuid('c4')]
/** Deux riz : 4 600 avant remise. */
const ITEMS = [{ product_id: RICE, name: 'Riz', quantity: 2, unit_price: 2300 }]

let db: PGlite
beforeEach(async () => {
  db = await createTestDb()
  await db.exec(`
    update restaurants set cashier_discount_limit = 10;
    insert into categories (id, restaurant_id, name) values ('${A.restaurant}', '${A.restaurant}', 'Plats');
    insert into products (id, restaurant_id, category_id, name, price) values ('${RICE}', '${A.restaurant}', '${A.restaurant}', 'Riz', 2300);
    insert into auth.users values ('${CASHIER}'), ('${WAITER}');
    insert into profiles (id, user_id, restaurant_id, full_name, role) values
      ('${CASHIER_PROFILE}', '${CASHIER}', '${A.restaurant}', 'Caissière', 'CASHIER'),
      ('${WAITER_PROFILE}', '${WAITER}', '${A.restaurant}', 'Serveur', 'WAITER');
    delete from orders;
  `)
})
afterEach(() => db.close())

const call = async (user: string, name: string, args: Record<string, unknown>) => {
  const names = Object.keys(args)
  const [{ sale }] = await asUser<{ sale: Receipt }>(db, user, `select ${name}(${names.map((key, i) => `${key} => $${i + 1}`).join(', ')}) as sale`, Object.values(args))
  return sale
}
const sell = (user: string, discount: number | null, over = {}) => call(user, 'create_order', {
  p_order_id: ORDER, p_order_type: 'TAKEAWAY', p_items: ITEMS, p_method: 'CASH', p_received: 5000, p_discount: discount, ...over,
})
const sendToKitchen = (user: string, discount: number | null = 0) => sell(user, discount, { p_method: null, p_received: null })
const pay = (user: string, discount: number | null, over = {}) => call(user, 'pay_order', { p_payment_id: PAYMENT, p_order_id: ORDER, p_method: 'CASH', p_received: 5000, p_discount: discount, ...over })
const sync = (user: string, discount: number | null, over = {}) => call(user, 'sync_sale', {
  p_operation_id: ORDER, p_restaurant_id: A.restaurant, p_seller_id: CASHIER_PROFILE, p_order_id: ORDER, p_age_seconds: 60,
  p_order: { order_type: 'TAKEAWAY', table_id: null, note: null, items: ITEMS }, p_method: 'CASH', p_received: 5000, p_discount: discount, ...over,
})
const syncPayment = (user: string, discount: number | null, over = {}) => sync(user, discount, { p_operation_id: PAYMENT, p_order: null, ...over })

const all = async (table: string) => (await db.query<Record<string, unknown>>(`select * from ${table}`)).rows
const expectSale = async (discount: number, by: string | null, received = 5000) => {
  expect(await all('orders')).toMatchObject([{ status: 'PAID', subtotal: '4600', discount: String(discount), total: String(4600 - discount), discount_by: by }])
  expect(await all('payments')).toMatchObject([{ amount: String(4600 - discount), received_amount: String(received), change_amount: String(received - 4600 + discount) }])
}

describe('à la vente', () => {
  it('le caissier accorde une remise jusqu’à son plafond, pas au-delà', async () => {
    await expect(sell(CASHIER, 461)).rejects.toMatchObject({ message: 'DISCOUNT_TOO_HIGH', detail: '10 %' })
    expect(await all('orders')).toEqual([])
    expect(await sell(CASHIER, 460)).toMatchObject({ status: 'PAID', total: 4140 })
    await expectSale(460, CASHIER_PROFILE)
  })

  it('sans réglage du gérant, un caissier n’accorde aucune remise', async () => {
    await db.exec('update restaurants set cashier_discount_limit = default')
    await expect(sell(CASHIER, 1)).rejects.toMatchObject({ message: 'DISCOUNT_TOO_HIGH', detail: '0 %' })
    expect(await sell(CASHIER, 0)).toMatchObject({ total: 4600 })
    await expectSale(0, null)
  })

  it('le gérant n’a pas de plafond : il peut même offrir la commande', async () => {
    expect(await sell(A.user, 4600, { p_received: 0 })).toMatchObject({ status: 'PAID', total: 0 })
    await expectSale(4600, A.profile, 0)
  })

  it('un serveur n’en accorde aucune', async () => {
    await expect(sendToKitchen(WAITER, 1)).rejects.toMatchObject({ message: 'DISCOUNT_TOO_HIGH' })
    expect(await sendToKitchen(WAITER)).toMatchObject({ total: 4600 })
  })

  it.each([-1, 4601, 'NaN', 'Infinity', '-Infinity'])('une remise de %s est refusée, même au gérant', async (discount) => {
    await expect(sell(A.user, discount as number)).rejects.toThrow('INVALID_ORDER')
    await sendToKitchen(A.user)
    await expect(pay(A.user, discount as number)).rejects.toThrow('INVALID_ORDER')
    await expect(syncPayment(A.user, discount as number)).rejects.toThrow()
    expect(await all('payments')).toEqual([])
  })

  it('renvoyée, la vente n’est comptée qu’une fois ; avec une autre remise, elle n’est jamais confirmée', async () => {
    const first = await sell(CASHIER, 460)
    await db.exec('update restaurants set cashier_discount_limit = 0')
    expect(await sell(CASHIER, 460)).toEqual(first)
    await expect(sell(CASHIER, 0)).rejects.toThrow('OPERATION_MISMATCH')
    await expectSale(460, CASHIER_PROFILE)
  })

  it('la version précédente de la caisse vend sans remise, comme avant', async () => {
    const args = { p_order_id: ORDER, p_order_type: 'TAKEAWAY', p_items: ITEMS }
    await call(CASHIER, 'create_order', args)
    await call(CASHIER, 'pay_order', { p_payment_id: PAYMENT, p_order_id: ORDER, p_method: 'CASH', p_received: 5000 })
    await expectSale(0, null)
  })
})

describe('à l’encaissement d’une commande en attente', () => {
  it('la remise peut être ajoutée, au nom de celui qui encaisse', async () => {
    await sendToKitchen(WAITER)
    expect(await pay(CASHIER, 400)).toMatchObject({ status: 'PAID', total: 4200 })
    await expectSale(400, CASHIER_PROFILE)
  })

  it('celle accordée par le gérant reste, même au-delà du plafond du caissier', async () => {
    await sendToKitchen(A.user, 2300)
    await expect(pay(CASHIER, 2000)).rejects.toMatchObject({ message: 'DISCOUNT_TOO_HIGH' })
    expect(await pay(CASHIER, 2300)).toMatchObject({ total: 2300 })
    await expectSale(2300, A.profile)
  })

  it('sans précision, la remise de la commande est gardée ; à zéro, elle est retirée', async () => {
    await sendToKitchen(CASHIER, 400)
    await pay(CASHIER, null)
    await expectSale(400, CASHIER_PROFILE)

    await db.exec('delete from orders')
    await sendToKitchen(CASHIER, 400)
    await pay(CASHIER, 0)
    await expectSale(0, null)
  })

  it('refusée, elle ne change ni la commande ni sa remise', async () => {
    await sendToKitchen(CASHIER, 400)
    await expect(pay(CASHIER, 100, { p_received: 4400 })).rejects.toThrow('INSUFFICIENT_AMOUNT')
    expect(await all('orders')).toMatchObject([{ status: 'SENT_TO_KITCHEN', discount: '400', total: '4200' }])
    expect(await all('payments')).toEqual([])
  })

  it('le même encaissement renvoyé est confirmé ; avec une autre remise, il est refusé', async () => {
    await sendToKitchen(CASHIER)
    const first = await pay(CASHIER, 400)
    expect(await pay(CASHIER, 400)).toEqual(first)
    await expect(pay(CASHIER, 100)).rejects.toThrow('ORDER_ALREADY_PAID')
    await expectSale(400, CASHIER_PROFILE)
  })

  it('renvoyer l’envoi en cuisine confirme la commande, même si sa remise a changé à l’encaissement', async () => {
    await sendToKitchen(CASHIER)
    await pay(CASHIER, 400)
    expect(await sendToKitchen(CASHIER)).toMatchObject({ status: 'PAID', total: 4200 })
  })
})

describe('hors connexion', () => {
  it('la remise est enregistrée avec la vente, une seule fois', async () => {
    const first = await sync(CASHIER, 460)
    expect(first).toMatchObject({ status: 'PAID', total: 4140, issues: [] })
    expect(await sync(CASHIER, 460)).toEqual(first)
    await expect(sync(CASHIER, 0)).rejects.toThrow('OPERATION_MISMATCH')
    await expectSale(460, CASHIER_PROFILE)
    expect(await all('sync_operations')).toMatchObject([{ discount: '460', needs_review: false }])
  })

  it('un paiement électronique est du montant remisé', async () => {
    await sync(CASHIER, 460, { p_method: 'WAAFI', p_received: 4140 })
    await expectSale(460, CASHIER_PROFILE, 4140)
    expect(await all('sync_operations')).toMatchObject([{ received_amount: '4140' }])
  })

  it('au-delà du plafond, la vente est gardée et signalée au gérant', async () => {
    expect(await sync(CASHIER, 1000)).toMatchObject({ total: 3600, issues: [{ code: 'DISCOUNT_TOO_HIGH', detail: '1000 sur 4600' }] })
    await expectSale(1000, CASHIER_PROFILE)
    expect(await all('sync_operations')).toMatchObject([{ needs_review: true }])
  })

  it('un caissier n’échappe pas au plafond en envoyant la vente au nom du gérant', async () => {
    expect(await sync(CASHIER, 1000, { p_seller_id: A.profile })).toMatchObject({ issues: [{ code: 'DISCOUNT_TOO_HIGH' }] })
    await db.exec('delete from orders')
    expect(await sync(A.user, 1000, { p_seller_id: A.profile })).toMatchObject({ issues: [] })
  })

  it('accordée à l’encaissement, elle change le total de la commande en attente', async () => {
    await sync(WAITER, 0, { p_method: null, p_received: null, p_seller_id: WAITER_PROFILE })
    expect(await syncPayment(CASHIER, 460)).toMatchObject({ status: 'PAID', total: 4140, issues: [] })
    await expectSale(460, CASHIER_PROFILE)
  })

  it('déjà accordée par le gérant, elle n’est pas signalée de nouveau à l’encaissement', async () => {
    await sendToKitchen(A.user, 2300)
    expect(await syncPayment(CASHIER, 2300)).toMatchObject({ total: 2300, issues: [] })
    await expectSale(2300, A.profile)
  })

  it('le montant reçu est comparé au total remisé', async () => {
    await expect(sync(CASHIER, 460, { p_received: 4139 })).rejects.toThrow('INSUFFICIENT_AMOUNT')
    expect(await sync(CASHIER, 460, { p_received: 4140 })).toMatchObject({ status: 'PAID' })
  })

  it('payée ailleurs avec une autre remise : rien n’est écrasé, la somme reçue ici est à vérifier', async () => {
    await sendToKitchen(CASHIER)
    await pay(CASHIER, 400, { p_payment_id: OTHER_PAYMENT })
    expect(await syncPayment(CASHIER, 0, { p_method: 'WAAFI' })).toMatchObject({ total: 4200, issues: [{ code: 'ORDER_ALREADY_PAID' }] })
    await expectSale(400, CASHIER_PROFILE)
    expect(await all('sync_operations')).toMatchObject([{ received_amount: '4600', needs_review: true }])
  })

  it('le même encaissement enregistré juste avant la coupure, avec un autre montant, est à vérifier', async () => {
    await sendToKitchen(CASHIER)
    await pay(CASHIER, 400)
    expect(await syncPayment(CASHIER, 400)).toMatchObject({ issues: [] })
    await db.exec('delete from sync_operations')
    expect(await syncPayment(CASHIER, 0)).toMatchObject({ issues: [{ code: 'ORDER_ALREADY_PAID' }] })
    await expectSale(400, CASHIER_PROFILE)
  })

  it('envoyée par la version précédente de la caisse, la vente passe sans remise', async () => {
    expect(await sync(CASHIER, null)).toMatchObject({ total: 4600, issues: [] })
    expect(await sync(CASHIER, null)).toMatchObject({ total: 4600, issues: [] })
    await expectSale(0, null)
  })
})

describe('réglages', () => {
  it('seul le gérant change le plafond et le tiroir-caisse', async () => {
    const save = (user: string, limit: number) => asUser(db, user, `update restaurants set cashier_discount_limit = $1, cash_drawer = true returning id`, [limit])
    expect(await save(CASHIER, 100)).toEqual([])
    expect(await save(A.user, 20)).toEqual([{ id: A.restaurant }])
    await expect(save(A.user, 101)).rejects.toThrow('cashier_discount_limit')
  })

  it('même la base refuse une remise plus grande que la commande', async () => {
    await sell(CASHIER, 0)
    await expect(db.exec('update orders set discount = 5000')).rejects.toThrow('orders_discount_valid')
  })
})
