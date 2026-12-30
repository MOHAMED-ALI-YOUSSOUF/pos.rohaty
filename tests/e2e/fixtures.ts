import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, test as base, expect } from '@playwright/test'
import type { APIRequestContext, BrowserContext, Page, WebSocketRoute } from '@playwright/test'
import { MOCK_URL } from '../../playwright.config'
import { IDS } from './ids'

type Row = Record<string, unknown>
type MockState = Record<'orders' | 'order_items' | 'payments' | 'cash_movements' | 'terminals' | 'restaurants' | 'profiles' | 'products' | 'categories' | 'restaurant_tables' | 'sync_operations', Row[]>

/** Coupe Internet et les imprimantes. Renvoie les appels au vrai Supabase, qui doivent rester vides. */
async function isolate(context: BrowserContext) {
  const supabaseCalls: string[] = []
  const isLocal = (url: URL) => ['localhost', '127.0.0.1'].includes(url.hostname)
  await context.route((url) => !isLocal(url), (route) => {
    const url = route.request().url()
    // Les autres domaines sont bloqués sans échec : certains antivirus injectent leur script.
    if (url.includes('supabase')) supabaseCalls.push(url)
    return route.abort()
  })
  await context.routeWebSocket(/.*/, (socket) => socket.close()) // QZ Tray
  return supabaseCalls
}
const expectIsolated = (calls: string[]) => expect(calls, 'les tests ne doivent jamais appeler le vrai Supabase').toEqual([])

interface InstalledApp {
  /** Ouvre le navigateur sur le profil de cette caisse. `asApp` : cette page seule dans sa fenêtre, sans barre d'adresse. */
  start: (options?: { asApp?: string; offline?: boolean }) => Promise<BrowserContext>
}

export const test = base.extend<{ mockState: () => Promise<MockState>; otherRegister: BrowserContext; installedApp: InstalledApp }>({
  // Chaque test repart d'une base neuve, sans accès à Internet ni aux imprimantes.
  context: async ({ context, request }, provide) => {
    await request.post(`${MOCK_URL}/__reset`)
    const calls = await isolate(context)
    await provide(context)
    expectIsolated(calls)
  },

  /** Une seconde caisse : autre navigateur, sans rien de commun avec la première. */
  otherRegister: async ({ browser, contextOptions }, provide) => {
    const context = await browser.newContext(contextOptions)
    const calls = await isolate(context)
    await provide(context)
    await context.close()
    expectIsolated(calls)
  },

  /** Un navigateur entier, dont le profil reste sur le disque quand il se ferme. Il est effacé à la fin de l'essai. */
  installedApp: async ({ request, channel, baseURL }, provide) => {
    await request.post(`${MOCK_URL}/__reset`)
    const profile = await mkdtemp(join(tmpdir(), 'rohaty-caisse-'))
    const calls: string[][] = []
    let running: BrowserContext | undefined
    await provide({
      start: async ({ asApp, offline } = {}) => {
        await running?.close()
        running = await chromium.launchPersistentContext(profile, { channel, offline, args: asApp ? [`--app=${baseURL}${asApp}`] : [] })
        calls.push(await isolate(running))
        return running
      },
    })
    await running?.close()
    await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
    expectIsolated(calls.flat())
  },

  mockState: async ({ request }, provide) => {
    await provide(async () => (await request.get(`${MOCK_URL}/__state`)).json())
  },
})

export { expect }

/** Modifie la base en administrateur, comme si cela venait d'ailleurs. */
export const sql = (request: APIRequestContext, query: string) => request.post(`${MOCK_URL}/__sql`, { data: { sql: query } })

/** Exécute l'opération sur le serveur, mais la caisse n'en reçoit jamais la réponse. Une seule fois. */
export const loseNextResponse = (context: BrowserContext, path: string) =>
  context.route(`${MOCK_URL}/rest/v1/${path}`, async (route) => { await route.fetch(); await route.abort() }, { times: 1 })

export const OFFLINE = 'Hors connexion.'
export const serviceWorkerReady = (page: Page) => page.waitForFunction(() => navigator.serviceWorker.controller !== null)

type LocalCart = { items: { quantity: number }[]; submission: { orderId: string } | null }
type LocalData = { register: unknown[]; openOrders: { id: string }[]; sales: Row[]; carts: Record<string, LocalCart> }

/** Contenu de la base locale, sans passer par le code testé. */
export const readLocal = (page: Page) => page.evaluate(() => new Promise<LocalData>((resolve, reject) => {
  const opening = indexedDB.open('rohaty-pos')
  opening.onerror = () => reject(opening.error)
  opening.onsuccess = () => {
    const db = opening.result
    const transaction = db.transaction(['register', 'carts', 'openOrders', 'sales'])
    const [register, openOrders, sales, carts] = ['register', 'openOrders', 'sales', 'carts'].map((name) => transaction.objectStore(name).getAll())
    const keys = transaction.objectStore('carts').getAllKeys()
    transaction.oncomplete = () => {
      db.close()
      resolve({
        register: register.result, openOrders: openOrders.result, sales: sales.result,
        carts: Object.fromEntries(keys.result.map((key, i) => [key, carts.result[i]])),
      })
    }
  }
}))

/** Attend que le panier soit réellement écrit sur l'appareil. */
export const cartSaved = (page: Page, quantity: number) => expect.poll(async () => {
  const saved: LocalCart | undefined = (await readLocal(page)).carts[IDS.profile]
  return saved?.items.reduce((sum, item) => sum + item.quantity, 0) ?? 0
}).toBe(quantity)

export async function signIn(page: Page, email: string) {
  await page.goto('/login')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Mot de passe').fill('mot-de-passe-de-test')
  await page.getByRole('button', { name: 'Se connecter' }).click()
}

export async function login(page: Page, email = 'caisse@test.local') {
  await signIn(page, email)
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible()
}

export async function openPos(page: Page) {
  await login(page)
  await page.goto('/pos')
  await expect(page.getByText('Resto Test')).toBeVisible()
}

export const product = (page: Page, name: string) => page.getByRole('main').getByRole('button', { name })
export const cart = (page: Page) => page.getByRole('complementary').last()
export const button = (page: Page, name: string) => cart(page).getByRole('button', { name })

export async function chooseTakeaway(page: Page) {
  await button(page, 'Sélectionner table').click()
  await page.getByRole('dialog').getByRole('button', { name: 'À emporter' }).click()
}

export async function payCash(page: Page) {
  await button(page, 'Encaisser').click()
  await page.getByRole('dialog').getByRole('spinbutton').fill('10000')
  await page.getByRole('dialog').getByRole('button', { name: 'Confirmer l’encaissement' }).click()
}

/** QZ Tray simulé : il accepte tout, et garde ce que la caisse voulait imprimer. */
export async function simulateQz(context: BrowserContext) {
    const printed: string[] = []
    let connection: WebSocketRoute | undefined
    await context.routeWebSocket(/.*/, (socket) => {
        connection = socket
        socket.onMessage((message) => {
            if (message === 'ping') return
            const { uid, call, params } = JSON.parse(String(message))
            if (call === 'print') printed.push(params.data.join(''))
            socket.send(JSON.stringify({ uid, result: call === 'getVersion' ? '2.2.6' : call === 'printers.find' ? params.query : null }))
        })
    })
    return { printed, restart: () => connection?.close() }
}
/** Aucun QZ Tray sur l'appareil, ou le navigateur interdit de le joindre : la connexion est refusée, jusqu'à `startQz`. */
export const refuseQz = (context: BrowserContext) => context.addInitScript(() => {
    class Refused { static CLOSED = 3; onerror?: (event: Event) => void; constructor() { setTimeout(() => this.onerror?.(new Event('error'))) } close() {} }
    window.WebSocket = new Proxy(window.WebSocket, { construct: (Real, [url]) => 'qzStarted' in window ? new Real(url) : new Refused() })
})
export const startQz = (page: Page) => page.evaluate(() => { Object.assign(window, { qzStarted: true }) })
export const usePrinter = (request: APIRequestContext) => sql(request, `update restaurants set receipt_printer_name = 'Imprimante de test', kitchen_printer_name = 'Imprimante de test'`)
