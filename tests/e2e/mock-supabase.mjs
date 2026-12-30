/**
 * Faux Supabase pour les tests navigateur (aucune donnée réelle) : un PostgreSQL en mémoire
 * avec le schéma, les migrations et les règles d'accès du projet, derrière une API qui imite
 * PostgREST pour ce que l'application utilise (eq, in, gte, lte, order, limit, rpc).
 *
 * Contrôle depuis les tests : POST /__reset, GET /__state, POST /__sql (requête en administrateur).
 */
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { asUser, createEmptyDb } from '../db/test-db.ts'
import { IDS } from './ids.ts'

const PORT = Number(process.env.MOCK_SUPABASE_PORT)
const createUser = (id, email) => ({ id, email, aud: 'authenticated', role: 'authenticated' })
// Deux restaurants, pour vérifier que rien ne passe de l'un à l'autre sur une même caisse.
const SEED_USERS = [
  createUser(IDS.user, 'caisse@test.local'), createUser(IDS.otherUser, 'autre@test.local'),
  createUser(IDS.waiterUser, 'serveur@test.local'), createUser(IDS.disabledUser, 'desactive@test.local'),
]
let USERS = [...SEED_USERS]
const PASSWORD = 'mot-de-passe-de-test'
const TABLES = ['restaurants', 'profiles', 'categories', 'products', 'restaurant_tables', 'terminals', 'orders', 'order_items', 'payments', 'cash_movements', 'sync_operations']
/** Ordre des lignes rendues aux tests, quand ce n'est pas la date de création. */
const STATE_ORDER = { order_items: 'ctid', sync_operations: 'synced_at' }

// Aucune imprimante : les tests ne doivent jamais imprimer pour de vrai.
const SEED = `
  truncate auth.users, ${TABLES.map((table) => `public.${table}`).join(', ')} cascade;
  alter sequence public.orders_order_number_seq restart;
  insert into auth.users values ${SEED_USERS.map(({ id }) => `('${id}')`).join(', ')};
  insert into public.restaurants (id, name, slug, primary_color, enabled_payment_methods) values
    ('${IDS.restaurant}', 'Resto Test', 'resto-test', '#f97316', '{CASH,WAAFI}'),
    ('${IDS.otherRestaurant}', 'Autre Resto', 'autre-resto', '#f97316', '{CASH}');
  insert into public.profiles (id, user_id, restaurant_id, full_name, role, is_active) values
    ('${IDS.profile}', '${IDS.user}', '${IDS.restaurant}', 'Caissier Test', 'OWNER', true),
    ('${IDS.otherProfile}', '${IDS.otherUser}', '${IDS.otherRestaurant}', 'Autre Caissier', 'OWNER', true),
    ('${IDS.waiterProfile}', '${IDS.waiterUser}', '${IDS.restaurant}', 'Serveur Test', 'WAITER', true),
    ('${IDS.disabledProfile}', '${IDS.disabledUser}', '${IDS.restaurant}', 'Ancien Caissier', 'CASHIER', false);
  insert into public.categories (id, restaurant_id, name, sort_order) values
    ('${IDS.mains}', '${IDS.restaurant}', 'Plats', 1),
    ('${IDS.drinks}', '${IDS.restaurant}', 'Boissons', 2),
    ('${IDS.otherCategory}', '${IDS.otherRestaurant}', 'Chaud', 1);
  insert into public.products (id, restaurant_id, category_id, name, price, sort_order) values
    ('${IDS.rice}', '${IDS.restaurant}', '${IDS.mains}', 'Riz au poulet', 2300, 1),
    ('${IDS.juice}', '${IDS.restaurant}', '${IDS.drinks}', 'Jus de mangue', 800, 2),
    ('${IDS.tea}', '${IDS.otherRestaurant}', '${IDS.otherCategory}', 'Thé', 200, 1);
  insert into public.restaurant_tables (id, restaurant_id, name) values ('${IDS.table}', '${IDS.restaurant}', 'Table 1');
`

const db = await createEmptyDb(process.env.MOCK_SUPABASE_STAGE)
await db.exec(SEED)

const toRows = (result) => result.map(({ row }) => row)
const readTable = async (userId, table) => toRows(await asUser(db, userId, `select to_jsonb(t) as row from public.${table} t`))

/** Relations que l'application demande avec `select('…, table(…)')`. */
const RELATIONS = {
  profiles: { restaurants: (row, { restaurants }) => restaurants.find((r) => r.id === row.restaurant_id) ?? null },
  payments: { orders: (row, { orders }) => orders.find((o) => o.id === row.order_id) ?? null },
  sync_operations: {
    orders: (row, { orders }) => orders.find((o) => o.id === row.order_id) ?? null,
    profiles: (row, { profiles }) => profiles.find((p) => p.id === row.seller_id) ?? null,
  },
  orders: {
    restaurants: (row, { restaurants }) => restaurants.find((r) => r.id === row.restaurant_id) ?? null,
    restaurant_tables: (row, { restaurant_tables }) => restaurant_tables.find((t) => t.id === row.table_id) ?? null,
    order_items: (row, { order_items }) => order_items.filter((i) => i.order_id === row.id),
    payments: (row, { payments }) => payments.filter((p) => p.order_id === row.id),
    profiles: (row, { profiles }) => profiles.find((p) => p.id === row.discount_by) ?? null,
  },
}

const filtersOf = (params) => [...params].filter(([key]) => !['select', 'order', 'limit', 'columns'].includes(key)).map(([key, condition]) => {
  const [, operator, expected] = condition.match(/^(\w+)\.(.*)$/)
  if (!['eq', 'in', 'gte', 'lte'].includes(operator)) throw new Error(`Filtre non pris en charge par le faux Supabase : ${key}=${condition}`)
  return { key, operator, expected: operator === 'in' ? expected.slice(1, -1).split(',') : expected }
})

async function select(userId, table, params) {
  const relations = RELATIONS[table] ?? {}
  const related = {}
  for (const name of Object.keys(relations)) related[name] = await readTable(userId, name)

  let rows = (await readTable(userId, table))
    .map((row) => ({ ...row, ...Object.fromEntries(Object.entries(relations).map(([name, find]) => [name, find(row, related)])) }))
    .filter((row) => filtersOf(params).every(({ key, operator, expected }) => {
      const value = String(key.split('.').reduce((current, part) => current?.[part], row))
      return { eq: value === expected, in: expected.includes(value), gte: value >= expected, lte: value <= expected }[operator]
    }))
  const [column, direction] = (params.get('order') ?? '').split('.')
  if (column) {
    const sign = direction === 'desc' ? -1 : 1
    rows = rows.sort((a, b) => (a[column] > b[column] ? sign : a[column] < b[column] ? -sign : 0))
  }
  return params.has('limit') ? rows.slice(0, Number(params.get('limit'))) : rows
}

/** `returning` seulement si la réponse est attendue, comme PostgREST : il exige le droit de lire. */
async function write(userId, table, method, params, body, wantsRows) {
  const returning = wantsRows ? ' returning to_jsonb(t) as row' : ''
  const columns = Object.keys([body].flat()[0] ?? {}).join(', ')
  if (method === 'POST') {
    return toRows(await asUser(db, userId, `insert into public.${table} as t (${columns})
      select ${columns} from jsonb_populate_recordset(null::public.${table}, $1)${returning}`, [[body].flat()]))
  }

  const filters = filtersOf(params)
  const where = filters.map(({ key, operator }, index) => {
    if (operator !== 'eq' && operator !== 'in') throw new Error(`Filtre d'écriture non pris en charge : ${operator}`)
    return `t.${key}::text = any ($${index + 1})`
  }).join(' and ')
  const values = filters.map(({ expected }) => [expected].flat())
  return toRows(await asUser(db, userId, method === 'DELETE'
    ? `delete from public.${table} t where ${where}${returning}`
    : `update public.${table} t set (${columns}) = (select ${columns} from jsonb_populate_record(null::public.${table}, $${values.length + 1})) where ${where}${returning}`,
  method === 'DELETE' ? values : [...values, body]))
}

async function rpc(userId, name, args) {
  const names = Object.keys(args ?? {})
  const [{ result }] = await asUser(db, userId, `select to_jsonb(public.${name}(${names.map((key, index) => `${key} => $${index + 1}`).join(', ')})) as result`, Object.values(args ?? {}))
  return result
}

/** Sessions ouvertes : une par appareil connecté, comme dans Supabase Auth. */
const sessions = new Map()

function createSession(user, id = randomUUID()) {
  sessions.set(id, user.id)
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const expiresAt = Math.floor(Date.now() / 1000) + 3600
  return {
    access_token: `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ sub: user.id, session_id: id, exp: expiresAt })}.${encode('test')}`,
    token_type: 'bearer', expires_in: 3600, expires_at: expiresAt, refresh_token: `refresh-${id}`, user,
  }
}

/** Compte et session désignés par le jeton de la requête, comme le ferait Supabase Auth. */
function readToken(request) {
  const payload = request.headers.authorization?.split('.')[1]
  const { sub, session_id } = payload ? JSON.parse(Buffer.from(payload, 'base64url').toString()) : {}
  return { user: USERS.find((user) => user.id === sub), session: session_id }
}

async function handle(request, url) {
  const chunks = []
  for await (const chunk of request) chunks.push(chunk)
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null

  if (url.pathname === '/__reset') { await db.exec(SEED); USERS = [...SEED_USERS]; sessions.clear(); return [200, {}] }
  if (url.pathname === '/__sql') return [200, (await db.query(body.sql, body.params)).rows]
  if (url.pathname === '/__state') {
    const state = {}
    for (const table of TABLES) {
      state[table] = toRows((await db.query(`select to_jsonb(t) as row from public.${table} t order by ${STATE_ORDER[table] ?? 'created_at'}`)).rows)
    }
    return [200, state]
  }

  if (url.pathname === '/auth/v1/signup') {
    if (USERS.some(({ email }) => email === body.email)) return [422, { code: 'user_already_exists', message: 'User already registered' }]
    const user = createUser(randomUUID(), body.email)
    USERS.push(user)
    await db.query('insert into auth.users values ($1)', [user.id])
    return [200, createSession(user)]
  }
  if (url.pathname === '/auth/v1/token') {
    if (url.searchParams.get('grant_type') === 'refresh_token') {
      const session = body.refresh_token.replace('refresh-', '')
      const user = USERS.find(({ id }) => id === sessions.get(session))
      return user ? [200, createSession(user, session)] : [400, { code: 'refresh_token_not_found', message: 'Invalid Refresh Token: Refresh Token Not Found' }]
    }
    const user = USERS.find(({ email }) => body.email === email && body.password === PASSWORD)
    return user ? [200, createSession(user)] : [400, { code: 'invalid_credentials', message: 'Invalid login credentials' }]
  }
  const { user, session } = readToken(request)
  if (url.pathname === '/auth/v1/user') {
    if (!user) return [401, { code: 'bad_jwt', message: 'invalid JWT' }]
    return sessions.has(session) ? [200, user] : [403, { code: 'session_not_found', message: 'Session from session_id claim in JWT does not exist' }]
  }
  if (url.pathname === '/auth/v1/logout') {
    const everywhere = url.searchParams.get('scope') !== 'local'
    for (const [id, owner] of sessions) if (id === session || (everywhere && owner === user?.id)) sessions.delete(id)
    return [204]
  }

  const userId = user?.id ?? null
  const functionName = url.pathname.match(/^\/rest\/v1\/rpc\/(\w+)$/)?.[1]
  if (functionName) return [200, await rpc(userId, functionName, body)]

  const table = url.pathname.match(/^\/rest\/v1\/(\w+)$/)?.[1]
  if (!TABLES.includes(table)) return [404, { code: 'PGRST205', message: `Route inconnue du faux Supabase : ${url.pathname}` }]
  if (request.method === 'HEAD') return [200]

  const wantsRows = request.method === 'GET' || request.headers.prefer?.includes('return=representation')
  const rows = request.method === 'GET'
    ? await select(userId, table, url.searchParams)
    : await write(userId, table, request.method, url.searchParams, body, wantsRows)
  if (!wantsRows) return [204]
  if (!request.headers.accept?.includes('vnd.pgrst.object+json')) return [200, rows]
  return rows.length === 1 ? [200, rows[0]] : [406, { code: 'PGRST116', message: `${rows.length} lignes` }]
}

createServer(async (request, response) => {
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': '*',
    'Access-Control-Allow-Headers': request.headers['access-control-request-headers'] ?? '*',
  }
  if (request.method === 'OPTIONS') return response.writeHead(204, cors).end()

  const reply = (status, payload) => {
    response.writeHead(status, { ...cors, 'Content-Type': 'application/json' })
    response.end(payload === undefined ? undefined : JSON.stringify(payload))
  }
  try {
    reply(...await handle(request, new URL(request.url, `http://127.0.0.1:${PORT}`)))
  } catch ({ code, message, detail = null, hint = null }) {
    // Une erreur PostgreSQL porte un code, que PostgREST transmet tel quel.
    if (code) reply(code === '42501' ? 403 : 400, { code, message, details: detail, hint })
    else { console.error(message); reply(500, { message }) }
  }
}).listen(PORT, '127.0.0.1')
