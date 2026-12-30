import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

/** Structure relevée en production, puis les migrations dans l'ordre d'application. */
const PRODUCTION = ['./schema.sql', '../../supabase/migrations/202612290001_secure_profiles_and_payment_methods.sql']
const STEP_1 = '../../supabase/migrations/202612290002_atomic_sales_and_roles.sql'
const STEP_2 = '../../supabase/migrations/202612290003_close_direct_writes.sql'
const OFFLINE_SALES = ['../../supabase/migrations/202612300001_offline_sales.sql', '../../supabase/migrations/202612300002_offline_payment_methods.sql']
const DISCOUNTS = '../../supabase/migrations/202612300003_discounts_and_cash_drawer.sql'
const STAGES = {
  production: PRODUCTION,
  /** Entre les deux étapes : l'ancienne version de l'application tourne encore. */
  transition: [...PRODUCTION, STEP_1, ...OFFLINE_SALES, DISCOUNTS],
  final: [...PRODUCTION, STEP_1, ...OFFLINE_SALES, STEP_2, DISCOUNTS],
}

/** Deux restaurants indépendants, chacun avec son propriétaire et une commande. */
export const A = {
  user: '00000000-0000-4000-8000-0000000000a1',
  restaurant: '00000000-0000-4000-8000-0000000000a2',
  profile: '00000000-0000-4000-8000-0000000000a3',
  order: '00000000-0000-4000-8000-0000000000a4',
}
export const B = {
  user: '00000000-0000-4000-8000-0000000000b1',
  restaurant: '00000000-0000-4000-8000-0000000000b2',
  profile: '00000000-0000-4000-8000-0000000000b3',
  order: '00000000-0000-4000-8000-0000000000b4',
}

export async function createEmptyDb(stage: keyof typeof STAGES = 'final') {
  // Montants en numeric(12,2) : « 2300.00 » et « 2300 » sont la même valeur.
  const db = new PGlite({ parsers: { 1700: (value) => String(Number(value)) } })
  for (const file of STAGES[stage]) await db.exec(readFileSync(new URL(file, import.meta.url), 'utf8'))
  return db
}

export async function createTestDb(stage?: keyof typeof STAGES) {
  const db = await createEmptyDb(stage)
  for (const [name, r] of Object.entries({ a: A, b: B })) {
    await db.exec(`
      insert into auth.users values ('${r.user}');
      insert into public.restaurants (id, name, slug, created_at) values ('${r.restaurant}', 'Restaurant ${name}', '${name}', now() - interval '1 year');
      insert into public.profiles (id, user_id, restaurant_id, full_name) values ('${r.profile}', '${r.user}', '${r.restaurant}', 'Gérant ${name}');
      insert into public.orders (id, restaurant_id, total) values ('${r.order}', '${r.restaurant}', 1000);
    `)
  }
  return db
}

/**
 * Exécute une requête comme le ferait l'API Supabase pour cet utilisateur
 * (`null` = visiteur non connecté) : la RLS s'applique.
 */
export async function asUser<T>(db: PGlite, userId: string | null, sql: string, params: unknown[] = []) {
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId ?? ''])
    await tx.exec(`set local role ${userId ? 'authenticated' : 'anon'}`)
    return (await tx.query<T>(sql, params)).rows
  })
}
