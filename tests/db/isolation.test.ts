import type { PGlite } from '@electric-sql/pglite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PAYMENT_METHODS } from '@/lib/constants'
import { A, B, asUser, createTestDb } from './test-db'

const NEWCOMER = '00000000-0000-4000-8000-0000000000c1'

let db: PGlite
afterEach(() => db.close())

describe.each(['transition', 'final'] as const)('isolation entre restaurants (%s)', (stage) => {
  beforeEach(async () => { db = await createTestDb(stage) })

  it('chaque caisse ne voit que ses propres commandes', async () => {
    expect(await asUser(db, A.user, 'select id from orders')).toEqual([{ id: A.order }])
    expect(await asUser(db, B.user, 'select id from orders')).toEqual([{ id: B.order }])
  })

  it('un visiteur non connecté ne voit ni commandes, ni paiements, ni profils', async () => {
    for (const table of ['orders', 'order_items', 'payments', 'profiles', 'cash_movements', 'restaurant_tables']) {
      expect(await asUser(db, null, `select * from ${table}`)).toEqual([])
    }
  })

  it('le menu public reste lisible sans connexion', async () => {
    await db.exec(`
      insert into categories (id, restaurant_id, name, is_active) values ('${A.restaurant}', '${A.restaurant}', 'Plats', true), ('${B.restaurant}', '${A.restaurant}', 'Masquée', false);
      insert into products (restaurant_id, category_id, name, price, is_available) values ('${A.restaurant}', '${A.restaurant}', 'Riz', 2300, true), ('${A.restaurant}', '${A.restaurant}', 'Épuisé', 1, false);
    `)
    expect(await asUser(db, null, `select name from restaurants where slug = 'a'`)).toEqual([{ name: 'Restaurant a' }])
    expect(await asUser(db, null, 'select name from categories')).toEqual([{ name: 'Plats' }])
    expect(await asUser(db, null, 'select name from products')).toEqual([{ name: 'Riz' }])
    // Le gérant, lui, voit aussi ce qui est masqué.
    expect(await asUser(db, A.user, 'select name from products')).toHaveLength(2)
  })
})

describe('inscription', () => {
  beforeEach(async () => {
    db = await createTestDb()
    await db.query('insert into auth.users values ($1)', [NEWCOMER])
  })
  const register = (user: string | null, slug = 'nouveau') =>
    asUser<{ id: string }>(db, user, `select create_restaurant('Nouveau', $1, 'Nouveau gérant') as id`, [slug])

  it('crée le restaurant et son gérant ensemble', async () => {
    const [{ id }] = await register(NEWCOMER)
    expect(await asUser(db, NEWCOMER, 'select restaurant_id, role, is_active from profiles')).toEqual([{ restaurant_id: id, role: 'OWNER', is_active: true }])
    expect((await db.query('select currency from restaurants where id = $1', [id])).rows).toEqual([{ currency: 'FDJ' }])
    await expect(register(NEWCOMER, 'encore')).rejects.toThrow('ALREADY_REGISTERED')
  })

  it('un nom déjà pris ne laisse pas de restaurant sans gérant', async () => {
    await expect(register(NEWCOMER, 'a')).rejects.toThrow('restaurants_slug_key')
    expect((await db.query('select count(*)::int as n from restaurants')).rows).toEqual([{ n: 2 }])
    expect(await register(NEWCOMER)).toHaveLength(1)
  })

  it('refuse un visiteur non connecté et toute création directe', async () => {
    await expect(register(null)).rejects.toThrow('permission denied for function')
    await expect(asUser(db, NEWCOMER, `insert into restaurants (name, slug) values ('x', 'x')`)).rejects.toThrow('permission denied')
    await expect(asUser(db, NEWCOMER, `insert into profiles (user_id, restaurant_id, full_name) values ($1, $2, 'x')`, [NEWCOMER, A.restaurant])).rejects.toThrow('permission denied')
  })
})

/** Entre les deux étapes, l'ancienne version encore en ligne doit continuer à tout faire. */
describe('version déjà en ligne, après l’étape 1 seulement', () => {
  beforeEach(async () => {
    db = await createTestDb('transition')
    await db.query('insert into auth.users values ($1)', [NEWCOMER])
  })

  it('vend, encaisse et annule comme avant', async () => {
    const [order] = await asUser<{ id: string }>(db, A.user, `insert into orders (restaurant_id, table_id, order_type, status, subtotal, discount, total, note, created_by)
      values ($1, null, 'TAKEAWAY', 'PAID', 2300, 0, 2300, null, $2) returning *`, [A.restaurant, A.profile])
    await asUser(db, A.user, `insert into order_items (order_id, product_id, product_name, quantity, unit_price, total, note) values ($1, null, 'Riz', 1, 2300, 2300, null)`, [order.id])
    const pay = (id: string) => asUser(db, A.user, `insert into payments (restaurant_id, order_id, amount, method, status, received_amount, change_amount, created_by)
      values ($1, $2, 2300, 'CASH', 'PAID', 3000, 700, $3)`, [A.restaurant, id, A.profile])
    await pay(order.id)
    expect(await asUser(db, A.user, `update orders set status = 'PAID' where id = $1 returning status`, [order.id])).toEqual([{ status: 'PAID' }])
    expect(await asUser(db, A.user, `update orders set status = 'CANCELLED' where id = $1 and status in ('OPEN', 'SENT_TO_KITCHEN') returning status`, [A.order])).toEqual([{ status: 'CANCELLED' }])
    // Amélioration immédiate : le double encaissement est déjà refusé.
    await expect(pay(order.id)).rejects.toThrow('payments_one_paid_per_order')
  })

  it('gère le catalogue, les tables, les réglages, les sorties et les images comme avant', async () => {
    const run = (sql: string, params: unknown[] = []) => asUser<{ id: string }>(db, A.user, sql, params)
    const [category] = await run(`insert into categories (restaurant_id, name) values ($1, 'Plats') returning id`, [A.restaurant])
    const [product] = await run(`insert into products (restaurant_id, category_id, name, price) values ($1, $2, 'Riz', 2300) returning id`, [A.restaurant, category.id])
    const tables = await run(`insert into restaurant_tables (restaurant_id, name) values ($1, 'T1'), ($1, 'T2') returning id`, [A.restaurant])
    const [movement] = await run(`insert into cash_movements (restaurant_id, type, amount, reason, created_by) values ($1, 'CASH_OUT', 500, 'pain', $2) returning id`, [A.restaurant, A.profile])
    const [image] = await run(`insert into storage.objects (bucket_id, name) values ('restaurant_assets', $1) returning id`, [`${A.restaurant}/logo.jpg`])

    expect(await run('update categories set is_active = false where id = $1 returning id', [category.id])).toHaveLength(1)
    expect(await run('update products set is_available = false where id = $1 returning id', [product.id])).toHaveLength(1)
    expect(await run('update restaurant_tables set is_active = false where id = $1 returning id', [tables[0].id])).toHaveLength(1)
    expect(await run(`update restaurants set name = 'Renommé', kitchen_printer_name = 'P1', enabled_payment_methods = '{CASH}' where id = $1 returning id`, [A.restaurant])).toHaveLength(1)
    for (const [table, id] of [['products', product.id], ['categories', category.id], ['restaurant_tables', tables[1].id], ['cash_movements', movement.id], ['storage.objects', image.id]]) {
      expect(await run(`delete from ${table} where id = $1 returning id`, [id])).toHaveLength(1)
    }
  })

  it('inscrit un nouveau restaurant comme avant', async () => {
    const [restaurant] = await asUser<{ id: string }>(db, NEWCOMER, `insert into restaurants (name, slug, currency) values ('Nouveau', 'nouveau', 'FDJ') returning id`)
    await asUser(db, NEWCOMER, `insert into profiles (user_id, restaurant_id, full_name, role) values ($1, $2, 'Nouveau', 'OWNER')`, [NEWCOMER, restaurant.id])
    expect(await asUser(db, NEWCOMER, 'select get_my_restaurant_id() as id')).toEqual([{ id: restaurant.id }])
  })

  it('mais un ancien restaurant sans gérant n’est plus à prendre', async () => {
    await db.query('delete from profiles where restaurant_id = $1', [B.restaurant])
    for (const { restaurant } of [A, B]) {
      await expect(asUser(db, NEWCOMER, `insert into profiles (user_id, restaurant_id, full_name) values ($1, $2, 'Intrus')`, [NEWCOMER, restaurant])).rejects.toThrow(/row-level security/)
    }
  })
})

it('la base accepte tous les modes de paiement proposés par la caisse', async () => {
  db = await createTestDb()
  const accepted = await db.query<{ method: string }>('select unnest(enum_range(null::payment_method))::text as method')
  expect(accepted.rows.map((row) => row.method)).toEqual(expect.arrayContaining(PAYMENT_METHODS.map(({ id }) => id)))
})
