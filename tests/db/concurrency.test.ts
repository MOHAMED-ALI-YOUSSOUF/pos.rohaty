import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { A } from './test-db'

/**
 * Caisses réellement simultanées. PGlite n'a qu'une connexion : ces essais demandent un vrai
 * PostgreSQL 17 et sont ignorés sans lui. Un serveur temporaire est créé, puis supprimé.
 *   PG_BIN=<dossier bin de PostgreSQL 17> npx vitest run tests/db/concurrency.test.ts
 */
const BIN = process.env.PG_BIN ?? ''
let port = 0
const FILES = {
  schema: './schema.sql',
  secure: '../../supabase/migrations/202612290001_secure_profiles_and_payment_methods.sql',
  step1: '../../supabase/migrations/202612290002_atomic_sales_and_roles.sql',
  step2: '../../supabase/migrations/202612290003_close_direct_writes.sql',
  offline: '../../supabase/migrations/202612300001_offline_sales.sql',
  offlineMethods: '../../supabase/migrations/202612300002_offline_payment_methods.sql',
  discounts: '../../supabase/migrations/202612300003_discounts_and_cash_drawer.sql',
}

const uuid = (kind: string, n = 0) => `00000000-0000-4000-8000-${kind}${String(n).padStart(12 - kind.length, '0')}`
const CASHIER = uuid('c1')
const NEWCOMER = uuid('c2')
const [RICE, JUICE] = [uuid('d1'), uuid('d2')]
const ORDER = uuid('f0')
const [PAYMENT, OTHER_PAYMENT] = [uuid('f1'), uuid('f2')]
const [TERMINAL, OTHER_TERMINAL] = [uuid('f3'), uuid('f4')]

type Result = { rows: string[]; errors: string[] }

/** Une connexion, le temps d'un script. Les erreurs n'arrêtent pas le script, comme des appels successifs. */
function psql(database: string, script: string, app = 'test') {
  return new Promise<Result>((resolve, reject) => {
    const child = spawn(join(BIN, 'psql'), ['-X', '-q', '-A', '-t', '-v', 'VERBOSITY=verbose', '-d', database], {
      env: { ...process.env, PGHOST: '127.0.0.1', PGPORT: String(port), PGUSER: 'postgres', PGCLIENTENCODING: 'UTF8', PGAPPNAME: app },
    })
    let [out, err] = ['', '']
    child.stdout.on('data', (chunk) => { out += chunk })
    child.stderr.on('data', (chunk) => { err += chunk })
    child.on('error', reject)
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(err))
      const errors = [...err.matchAll(/ERROR:\s+(\w{5}): (.*)/g)].map(([, sqlState, message]) =>
        (sqlState === 'P0001' ? message : `${sqlState} ${message}`).trim())
      resolve({ rows: out.split(/\r?\n/).filter(Boolean), errors })
    })
    child.stdin.end(script)
  })
}

async function run(database: string, script: string) {
  const { rows, errors } = await psql(database, script)
  if (errors.length > 0) throw new Error(errors.join('\n'))
  return rows
}
const query = async (sql: string) => JSON.parse((await run(db, `select coalesce(json_agg(t), '[]') from (${sql}) t`)).join(''))

const as = (user: string, sql: string) => `set request.jwt.claim.sub = '${user}'; set role authenticated; ${sql}; `

const waitUntil = (condition: string) => `do $$ begin
  for i in 1..400 loop
    if ${condition} then return; end if;
    perform pg_sleep(0.02), pg_stat_clear_snapshot();
  end loop;
  raise exception 'ATTENTE_TROP_LONGUE';
end $$; `
const session = (app: string, state: string) =>
  `exists (select 1 from pg_stat_activity where datname = current_database() and application_name = '${app}' and ${state})`
const SECOND_IS_BLOCKED = session('second', `wait_event_type = 'Lock'`)
const FIRST_IS_PAUSED = waitUntil(session('first', `wait_event = 'PgSleep'`))

/**
 * Deux opérations qui se chevauchent à coup sûr : la première a fait son travail mais n'est
 * validée (ou annulée, comme après une panne) qu'une fois la seconde arrivée et mise en attente.
 */
const overlap = (first: string, second: string, end = 'commit') => Promise.all([
  psql(db, `begin; ${first} reset role; ${waitUntil(SECOND_IS_BLOCKED)} ${end};`, 'first'),
  psql(db, `${FIRST_IS_PAUSED} ${second}`, 'second'),
])

type Method = 'CASH' | 'WAAFI' | null
const sell = (id = ORDER, method: Method = 'CASH', discount = 0) => as(CASHIER, `select create_order('${id}', 'TAKEAWAY',
  '[{"product_id":"${RICE}","quantity":1,"unit_price":2300},{"product_id":"${JUICE}","quantity":2,"unit_price":800}]',
  p_method => ${method ? `'${method}'` : 'null'}, p_received => 5000, p_discount => ${discount})`)
const pay = (payment: string, user = A.user, order = ORDER, method: Method = 'CASH', discount = 0) => as(user, `select pay_order('${payment}', '${order}', '${method}', 5000, p_discount => ${discount})`)
const cancel = (user = A.user, order = ORDER) => as(user, `select cancel_order('${order}')`)
/** Vente faite hors connexion puis envoyée ; sans `content`, encaissement d'une commande existante. */
const sync = (operation: string, { method = 'CASH' as Method, content = true, user = CASHIER, order = ORDER, discount = 0 } = {}) => as(user, `select sync_sale(
  '${operation}', '${A.restaurant}', '${A.profile}', '${order}', 60,
  ${content ? `'{"order_type":"TAKEAWAY","table_id":null,"note":null,"items":[{"product_id":"${RICE}","name":"Riz","quantity":1,"unit_price":2300},{"product_id":"${JUICE}","name":"Jus","quantity":2,"unit_price":800}]}'` : 'null'},
  ${method && 5000}, 'C1-001', p_method => ${method ? `'${method}'` : 'null'}, p_discount => ${discount})`)
const receipt = ({ rows }: Result) => JSON.parse(rows[0])

const PAID_ONCE = [{ status: 'PAID', discount: 0, total: 3900, items: 2, items_total: 3900, payments: 1, paid: 3900 }]
const summary = () => query(`
  select o.status, o.discount, o.total, i.items, i.items_total, p.payments, p.paid from orders o,
    lateral (select count(*) as items, sum(total) as items_total from order_items where order_id = o.id) i,
    lateral (select count(*) as payments, coalesce(sum(amount), 0) as paid from payments where order_id = o.id) p`)

/** Un port libre, hors de la plage que Windows distribue aux autres programmes. */
async function freePort(): Promise<number> {
  const candidate = 20_000 + Math.floor(Math.random() * 10_000)
  const free = await new Promise<boolean>((resolve) => {
    const server = createServer().on('error', () => resolve(false))
    server.listen(candidate, '127.0.0.1', () => server.close(() => resolve(true)))
  })
  return free ? candidate : freePort()
}

let folder = ''
let db = ''
let databases = 0
const createDatabase = async (template: 'transition' | 'final') => {
  db = `essai_${++databases}`
  await run('postgres', `create database ${db} template ${template}`)
}

describe.skipIf(!BIN)('caisses simultanées, sur un vrai PostgreSQL', () => {
  const pg = (command: string, args: string[]) => {
    const { status } = spawnSync(join(BIN, command), args, { stdio: 'ignore' })
    if (status === 0) return
    const log = join(folder, 'log')
    throw new Error(`${command} a échoué. ${existsSync(log) ? readFileSync(log, 'utf8') : ''}`)
  }

  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), 'rohaty-pg-'))
    port = await freePort()
    const data = join(folder, 'data')
    pg('initdb', ['-D', data, '-U', 'postgres', '-A', 'trust', '-E', 'UTF8', '--locale=C'])
    pg('pg_ctl', ['-D', data, '-l', join(folder, 'log'), '-w', '-o', `-p ${port} -c listen_addresses=127.0.0.1`, 'start'])

    // Chaque fichier est appliqué d'un bloc, comme une migration Supabase.
    const apply = (database: string, file: string) => run(database, `begin; ${readFileSync(new URL(file, import.meta.url), 'utf8')}\n; commit;`)
    await run('postgres', 'create database production')
    await apply('production', FILES.schema)
    await apply('production', FILES.secure)
    await run('production', `
      insert into auth.users values ('${A.user}'), ('${CASHIER}'), ('${NEWCOMER}');
      insert into restaurants (id, name, slug) values ('${A.restaurant}', 'Resto', 'resto');
      insert into profiles (id, user_id, restaurant_id, full_name, role) values
        ('${A.profile}', '${A.user}', '${A.restaurant}', 'Gérante', 'OWNER'), (default, '${CASHIER}', '${A.restaurant}', 'Caissier', 'CASHIER');
      insert into categories (id, restaurant_id, name) values ('${A.restaurant}', '${A.restaurant}', 'Plats');
      insert into products (id, restaurant_id, category_id, name, price) values
        ('${RICE}', '${A.restaurant}', '${A.restaurant}', 'Riz', 2300), ('${JUICE}', '${A.restaurant}', '${A.restaurant}', 'Jus', 800);`)
    await run('postgres', 'create database transition template production')
    await apply('transition', FILES.step1)
    await apply('transition', FILES.offline)
    await apply('transition', FILES.offlineMethods)
    await apply('transition', FILES.discounts)
    await run('transition', 'update restaurants set cashier_discount_limit = 10')
    await run('postgres', 'create database final template transition')
    await apply('final', FILES.step2)
  }, 300_000)

  afterAll(() => {
    if (!folder) return
    spawnSync(join(BIN, 'pg_ctl'), ['-D', join(folder, 'data'), '-m', 'immediate', '-w', 'stop'], { stdio: 'ignore' })
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }, 60_000)

  beforeEach(() => createDatabase('final'))

  it('tourne sur la même version majeure que la production', async () => {
    expect(await query(`select current_setting('server_version_num')::int / 10000 as version`)).toEqual([{ version: 17 }])
  })

  describe('une commande en attente', () => {
    beforeEach(() => run(db, sell(ORDER, null)))

    it('encaissée par deux caisses : une seule y parvient', async () => {
      const [first, second] = await overlap(pay(PAYMENT), pay(OTHER_PAYMENT, CASHIER))
      expect(receipt(first)).toMatchObject({ status: 'PAID' })
      expect(second).toEqual({ rows: [], errors: ['ORDER_ALREADY_PAID'] })
      expect(await summary()).toEqual(PAID_ONCE)
    })

    it('si la première caisse tombe en panne avant la fin, la seconde encaisse', async () => {
      const [, second] = await overlap(pay(PAYMENT), pay(OTHER_PAYMENT, CASHIER), 'rollback')
      expect(receipt(second)).toMatchObject({ status: 'PAID' })
      expect(await summary()).toEqual(PAID_ONCE)
    })

    it('le même encaissement reçu deux fois en même temps est confirmé deux fois, compté une fois', async () => {
      const [first, second] = await overlap(pay(PAYMENT), pay(PAYMENT))
      expect(receipt(second)).toEqual(receipt(first))
      expect(await summary()).toEqual(PAID_ONCE)
    })

    it('encaissée par deux caisses avec des remises différentes : celle qui a encaissé est gardée', async () => {
      const [first, second] = await overlap(pay(PAYMENT, CASHIER, ORDER, 'CASH', 300), pay(OTHER_PAYMENT, A.user, ORDER, 'CASH', 1000))
      expect(receipt(first)).toMatchObject({ status: 'PAID', total: 3600 })
      expect(second).toEqual({ rows: [], errors: ['ORDER_ALREADY_PAID'] })
      expect(await summary()).toMatchObject([{ discount: 300, total: 3600, payments: 1, paid: 3600 }])
    })

    it('encaissée ici pendant qu’on l’annule là : elle reste payée', async () => {
      const [, second] = await overlap(pay(PAYMENT), cancel(CASHIER))
      expect(second.errors).toEqual(['ORDER_ALREADY_PAID'])
      expect(await summary()).toEqual(PAID_ONCE)
    })

    it('annulée ici pendant qu’on l’encaisse là : aucun paiement', async () => {
      const [, second] = await overlap(cancel(CASHIER), pay(PAYMENT))
      expect(second.errors).toEqual(['ORDER_CANCELLED'])
      expect(await summary()).toMatchObject([{ status: 'CANCELLED', payments: 0 }])
    })
  })

  describe('une vente', () => {
    it('reçue deux fois en même temps n’est enregistrée qu’une fois', async () => {
      const [first, second] = await overlap(sell(), sell())
      expect(receipt(second)).toEqual(receipt(first))
      expect(await summary()).toEqual(PAID_ONCE)
    })

    it('dont le premier envoi échoue est enregistrée par le second', async () => {
      const [, second] = await overlap(sell(), sell(), 'rollback')
      expect(receipt(second)).toMatchObject({ status: 'PAID', total: 3900 })
      expect(await summary()).toEqual(PAID_ONCE)
    })

    it('garde toutes ses lignes si le gérant supprime un produit au même moment', async () => {
      // Suspend la vente entre la vérification des produits et l'écriture des lignes.
      await run(db, `create function pause() returns trigger language plpgsql security definer as $f$ begin
          for i in 1..400 loop
            if ${SECOND_IS_BLOCKED} or not exists (select 1 from public.products where id = '${RICE}') then return new; end if;
            perform pg_sleep(0.02), pg_stat_clear_snapshot();
          end loop;
          raise exception 'ATTENTE_TROP_LONGUE';
        end $f$;
        create trigger pause before insert on orders for each row execute function pause();`)
      const [sale, removal] = await Promise.all([
        psql(db, sell(), 'first'),
        psql(db, FIRST_IS_PAUSED + as(A.user, `delete from products where id = '${RICE}'`), 'second'),
      ])
      expect([...sale.errors, ...removal.errors]).toEqual([])
      expect(await summary()).toEqual(PAID_ONCE)
      expect(await query('select product_name from order_items order by product_name')).toEqual([{ product_name: 'Jus' }, { product_name: 'Riz' }])
    })
  })

  describe('une vente hors connexion envoyée au même moment', () => {
    it('par deux onglets n’est enregistrée qu’une fois', async () => {
      const [first, second] = await overlap(sync(ORDER), sync(ORDER))
      expect(receipt(second)).toEqual(receipt(first))
      expect(await summary()).toEqual(PAID_ONCE)
      expect(await query('select id from sync_operations')).toEqual([{ id: ORDER }])
    })

    it('que son premier envoi, resté sans réponse, n’est comptée qu’une fois', async () => {
      for (const [first, second] of [[sell(), sync(ORDER)], [sync(ORDER), sell()]]) {
        await run(db, 'delete from orders')
        const results = await overlap(first, second)
        expect(results.flatMap(({ errors }) => errors)).toEqual([])
        expect(await summary()).toEqual(PAID_ONCE)
      }
    })

    it('qu’un encaissement sur une autre caisse : un seul paiement, l’autre est à vérifier', async () => {
      await run(db, sell(ORDER, null))
      const [, second] = await overlap(pay(OTHER_PAYMENT), sync(PAYMENT, { content: false }))
      expect(receipt(second)).toMatchObject({ status: 'PAID', issues: [{ code: 'ORDER_ALREADY_PAID' }] })
      expect(await summary()).toEqual(PAID_ONCE)
      expect(await query('select id, needs_review from sync_operations')).toEqual([{ id: PAYMENT, needs_review: true }])
    })

    it('qu’une annulation : la commande reste annulée, les espèces sont à vérifier', async () => {
      await run(db, sell(ORDER, null))
      const [, second] = await overlap(cancel(), sync(PAYMENT, { content: false }))
      expect(receipt(second)).toMatchObject({ status: 'CANCELLED', issues: [{ code: 'ORDER_CANCELLED' }] })
      expect(await summary()).toMatchObject([{ status: 'CANCELLED', payments: 0 }])
    })
  })

  it('deux caisses déclarées en même temps ont des numéros différents ; la même, un seul', async () => {
    const register = (id: string) => as(CASHIER, `select register_terminal('${id}')`)
    const different = await overlap(register(TERMINAL), register(OTHER_TERMINAL))
    expect(different.map(({ rows }) => rows)).toEqual([['1'], ['2']])
    await run(db, 'delete from terminals')
    const same = await overlap(register(TERMINAL), register(TERMINAL))
    expect(same.map(({ rows }) => rows)).toEqual([['1'], ['1']])
    expect(await query('select id, number from terminals')).toEqual([{ id: TERMINAL, number: 1 }])
  })

  it('la même sortie de caisse reçue deux fois en même temps n’est comptée qu’une fois', async () => {
    const cashOut = as(A.user, `insert into cash_movements (id, restaurant_id, amount, reason, created_by)
      values ('${PAYMENT}', '${A.restaurant}', 500, 'Pain', '${A.profile}')`)
    const [first, second] = await overlap(cashOut, cashOut)
    expect(first.errors).toEqual([])
    expect(second.errors).toEqual([expect.stringMatching(/^23505 .*cash_movements_pkey/)])
    expect(await query('select amount from cash_movements')).toEqual([{ amount: 500 }])
  })

  it('une inscription envoyée deux fois en même temps ne crée qu’un restaurant', async () => {
    const signUp = as(NEWCOMER, `select create_restaurant('Nouveau', 'nouveau', 'Gérante')`)
    const [first, second] = await overlap(signUp, signUp)
    expect([first.errors.length, second.errors.length]).toEqual([0, 1])
    expect(await query(`select r.name, p.role from restaurants r left join profiles p on p.restaurant_id = r.id where r.slug <> 'resto'`))
      .toEqual([{ name: 'Nouveau', role: 'OWNER' }])
  })

  describe('entre les étapes 1 et 2, une ancienne et une nouvelle caisse', () => {
    beforeEach(async () => {
      await createDatabase('transition')
      await run(db, sell(ORDER, null))
    })
    const oldPayment = as(CASHIER, `insert into payments (restaurant_id, order_id, amount, method, received_amount, change_amount)
      values ('${A.restaurant}', '${ORDER}', 3900, 'CASH', 5000, 1100)`)
    const REFUSED = [expect.stringMatching(/^23505 .*payments_one_paid_per_order/)]

    it('l’ancienne encaisse d’abord : la nouvelle est refusée', async () => {
      const [first, second] = await overlap(oldPayment, pay(PAYMENT))
      expect([first.errors, second.errors]).toEqual([[], REFUSED])
      expect(await summary()).toMatchObject([{ payments: 1 }])
    })

    it('la nouvelle encaisse d’abord : l’ancienne est refusée', async () => {
      const [first, second] = await overlap(pay(PAYMENT), oldPayment)
      expect([first.errors, second.errors]).toEqual([[], REFUSED])
      expect(await summary()).toEqual(PAID_ONCE)
    })
  })

  it('douze caisses en désordre sur les mêmes commandes : les comptes restent justes', async () => {
    const pick = (count: number) => Math.floor(Math.random() * count)
    const operations = () => {
      const order = pick(40)
      const id = uuid('e', order)
      const payment = uuid('b', order * 10 + pick(3))
      const method = (['CASH', 'WAAFI'] as const)[pick(2)]
      const discount = pick(2) * 300
      return [
        sell(id, method, discount), sell(id, null, discount), sell(id, null), pay(payment, CASHIER, id, method, discount), pay(payment, CASHIER, id, method), cancel(CASHIER, id),
        sync(id, { order: id, method, discount }), sync(id, { order: id, method: null, discount }), sync(payment, { order: id, method, discount, content: false }), sync(payment, { order: id, method, discount }),
      ][pick(10)]
    }
    const results = await Promise.all(Array.from({ length: 12 }, () =>
      psql(db, Array.from({ length: 250 }, operations).join('\n'))))

    // Seuls des refus prévus : ni blocage mutuel, ni erreur technique.
    const refusals = new Set(results.flatMap(({ errors }) => errors))
    expect(['ORDER_ALREADY_PAID', 'ORDER_CANCELLED', 'ORDER_NOT_FOUND', 'OPERATION_MISMATCH']).toEqual(expect.arrayContaining([...refusals]))
    expect(results.reduce((sum, { rows, errors }) => sum + rows.length + errors.length, 0)).toBe(12 * 250)

    const orders: { status: string; discount: number; total: number; items: number; items_total: number; payments: number; paid: number }[] = await summary()
    expect(orders).toHaveLength(40)
    for (const order of orders) {
      const paid = order.status === 'PAID'
      expect(order).toMatchObject({ total: 3900 - order.discount, items: 2, items_total: 3900, payments: paid ? 1 : 0, paid: paid ? order.total : 0 })
    }
    expect(new Set(orders.map(({ status }) => status))).toContain('PAID')
    expect(new Set(orders.map(({ discount }) => discount))).toEqual(new Set([0, 300]))
    // Argent reçu hors connexion : compté dans un paiement du même moyen, ou signalé au gérant. Jamais oublié.
    expect(await query(`select s.id, s.method from sync_operations s join orders o on o.id = s.order_id
      where s.method is not null and not s.needs_review and not exists (
        select 1 from payments p where p.order_id = o.id and p.method = s.method and p.amount = 3900 - s.discount and (p.id = s.id or p.created_at = o.created_at)
      )`)).toEqual([])
    expect(await query('select count(*) from sync_operations where needs_review')).not.toEqual([{ count: 0 }])
    expect(await query('select count(*) - count(distinct order_number) as duplicates from orders')).toEqual([{ duplicates: 0 }])
  }, 120_000)
}, 60_000)
