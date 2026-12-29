import type { BrowserContext, Page } from '@playwright/test'
import { MOCK_URL } from '../../playwright.config'
import { button, cart, chooseTakeaway, expect, login, loseNextResponse, openPos, payCash, product, signIn, sql, test } from './fixtures'
import { IDS } from './ids'

const OFFLINE = 'Hors connexion.'
const serviceWorkerReady = (page: Page) => page.waitForFunction(() => navigator.serviceWorker.controller !== null)

type LocalCart = { items: { quantity: number }[]; submission: { orderId: string } | null }

/** Contenu de la base locale, sans passer par le code testé. */
const readLocal = (page: Page) => page.evaluate(() => new Promise<{ register: unknown[]; carts: Record<string, LocalCart> }>((resolve, reject) => {
    const opening = indexedDB.open('rohaty-pos')
    opening.onerror = () => reject(opening.error)
    opening.onsuccess = () => {
        const db = opening.result
        const transaction = db.transaction(['register', 'carts'])
        const register = transaction.objectStore('register').getAll()
        const keys = transaction.objectStore('carts').getAllKeys()
        const carts = transaction.objectStore('carts').getAll()
        transaction.oncomplete = () => {
            db.close()
            resolve({ register: register.result, carts: Object.fromEntries(keys.result.map((key, i) => [key, carts.result[i]])) })
        }
    }
}))

/** Attend que le panier soit réellement écrit sur l'appareil. */
const cartSaved = (page: Page, quantity: number) => expect.poll(async () => {
    const saved: LocalCart | undefined = (await readLocal(page)).carts[IDS.profile]
    return saved?.items.reduce((sum, item) => sum + item.quantity, 0) ?? 0
}).toBe(quantity)

/** Le Wi-Fi fonctionne, mais Supabase est injoignable : `navigator.onLine` reste vrai. */
const cutSupabase = (context: BrowserContext) => context.route(`${MOCK_URL}/**`, (route) => route.abort())

test('le panier survit à un rechargement puis à la fermeture de la caisse', async ({ page, context }) => {
    await openPos(page)
    await product(page, 'Riz au poulet').click()
    await product(page, 'Riz au poulet').click()
    await product(page, 'Jus de mangue').click()
    await cart(page).getByPlaceholder(/Note/).fill('sans oignons')
    await button(page, 'Sélectionner table').click()
    await page.getByRole('dialog').getByRole('button', { name: 'Table 1' }).click()
    await cartSaved(page, 3)

    await page.reload()
    await expect(page.getByText('Panier retrouvé')).toBeVisible()
    await expect(cart(page).getByText(/^5\s400 FDJ$/)).toBeVisible()

    await page.close()
    const reopened = await context.newPage()
    await reopened.goto('/pos')
    await expect(cart(reopened).getByText(/^5\s400 FDJ$/)).toBeVisible()
    await expect(cart(reopened).getByPlaceholder(/Note/)).toHaveValue('sans oignons')
    await expect(button(reopened, 'Table 1')).toBeVisible()

    await reopened.getByRole('button', { name: 'Vider' }).click()
    await expect(cart(reopened).getByText('Cliquez sur un produit')).toBeVisible()
    await cartSaved(reopened, 0)
})

test('un panier payé ne réapparaît jamais, même si la caisse se ferme pendant l’impression', async ({ page, context, request, mockState }) => {
    // Imprimante qui ne répond jamais : l'impression reste en cours.
    await context.routeWebSocket(/.*/, () => {})
    await sql(request, `update restaurants set receipt_printer_name = 'Imprimante muette'`)
    await openPos(page)
    await product(page, 'Riz au poulet').click()
    await chooseTakeaway(page)
    await cartSaved(page, 1)
    await payCash(page)
    await expect(page.getByText('Commande #1 encaissée')).toBeVisible()
    await cartSaved(page, 0)
    await expect(page.getByText(/Ticket client imprimé|impression du reçu impossible/)).toHaveCount(0)

    await page.reload()
    await expect(product(page, 'Riz au poulet')).toBeEnabled()
    await expect(cart(page).getByText('Cliquez sur un produit')).toBeVisible()
    expect((await mockState()).orders).toHaveLength(1)
})

test('caisse fermée pendant une vente : au retour, elle la vérifie sans l’enregistrer deux fois', async ({ page, context, mockState }) => {
    await openPos(page)
    await product(page, 'Riz au poulet').click()
    await chooseTakeaway(page)
    // Le serveur enregistre la vente, mais la caisse se ferme avant de recevoir sa réponse.
    await context.route(`${MOCK_URL}/rest/v1/rpc/create_order`, async (route) => { await route.fetch() })
    await payCash(page)
    await expect.poll(async () => (await mockState()).orders).toHaveLength(1)
    const [order] = (await mockState()).orders
    expect((await readLocal(page)).carts[IDS.profile].submission).toMatchObject({ orderId: order.id })
    await page.close()
    await context.unroute(`${MOCK_URL}/rest/v1/rpc/create_order`)

    const reopened = await context.newPage()
    await reopened.goto('/pos')
    await expect(cart(reopened).getByText(/Réponse du serveur non reçue/)).toBeVisible()
    await expect(product(reopened, 'Jus de mangue')).toBeDisabled()
    await button(reopened, 'Vérifier la commande').click()
    await expect(reopened.getByText('Commande #1 encaissée')).toBeVisible()
    await cartSaved(reopened, 0)

    const { orders, payments } = await mockState()
    expect(orders).toHaveLength(1)
    expect(payments).toMatchObject([{ amount: 2300, received_amount: 10000, change_amount: 7700 }])
})

test('signale un prix modifié et retire un produit supprimé d’un panier retrouvé', async ({ page, request }) => {
    await openPos(page)
    await product(page, 'Riz au poulet').click()
    await product(page, 'Jus de mangue').click()
    await cartSaved(page, 2)
    await sql(request, `update products set price = 2500 where id = '${IDS.rice}'`)
    await sql(request, `update products set is_available = false where id = '${IDS.juice}'`)

    await page.reload()
    await expect(page.getByText(/des prix ou des produits ont changé/)).toBeVisible()
    await expect(cart(page).getByText(/^2\s500 FDJ$/).last()).toBeVisible()
    await expect(cart(page).getByText('Jus de mangue')).toHaveCount(0)
})

test('un second onglet ne recopie pas le panier en cours', async ({ page, context }) => {
    await openPos(page)
    await product(page, 'Riz au poulet').click()
    await cartSaved(page, 1)

    const second = await context.newPage()
    await second.goto('/pos')
    await expect(second.getByText(/déjà ouverte dans un autre onglet/)).toBeVisible()
    await expect(cart(second).getByText('Cliquez sur un produit')).toBeVisible()

    // Il reste utilisable, sans écraser le panier du premier.
    await product(second, 'Jus de mangue').click()
    await product(second, 'Jus de mangue').click()
    await expect(cart(second).getByText(/^1\s600 FDJ$/).last()).toBeVisible()
    await cartSaved(page, 1)
})

test('la caisse vend normalement si le stockage local est refusé', async ({ page, mockState }) => {
    await page.addInitScript(() => { IDBFactory.prototype.open = () => { throw new DOMException('refusé', 'SecurityError') } })
    await openPos(page)
    await expect(page.getByText(/ne peut pas conserver le panier/)).toBeVisible()
    await product(page, 'Riz au poulet').click()
    await chooseTakeaway(page)
    await payCash(page)
    await expect(page.getByText('Commande #1 encaissée')).toBeVisible()
    expect((await mockState()).payments).toHaveLength(1)
})

test('coupure pendant une commande : tout reste modifiable, rien ne part, puis la vente reprend', async ({ page, context, mockState }) => {
    await openPos(page)
    await expect(page.getByText('En ligne')).toBeVisible()
    await product(page, 'Riz au poulet').click()
    await chooseTakeaway(page)

    await context.setOffline(true)
    await expect(page.getByText(OFFLINE)).toBeVisible()
    await expect(button(page, 'Cuisine')).toBeDisabled()
    await expect(button(page, 'Encaisser')).toBeDisabled()
    await product(page, 'Jus de mangue').click()
    await expect(cart(page).getByText(/^3\s100 FDJ$/)).toBeVisible()

    await page.getByRole('button', { name: 'Commandes' }).click()
    await expect(cart(page).getByText(/Liste indisponible hors connexion/)).toBeVisible()
    await page.getByRole('button', { name: 'Nouvelle' }).first().click()
    await page.getByRole('button', { name: 'Sortie' }).click()
    await expect(page.getByRole('dialog').getByRole('button', { name: 'Retirer de la caisse' })).toBeDisabled()
    await page.keyboard.press('Escape')
    expect((await mockState()).orders).toEqual([])

    await context.setOffline(false)
    await expect(page.getByText(OFFLINE)).toHaveCount(0, { timeout: 12_000 })
    await payCash(page)
    await expect(page.getByText('Commande #1 encaissée')).toBeVisible()
    const { orders, payments } = await mockState()
    expect(orders).toMatchObject([{ total: 3100 }])
    expect(payments).toMatchObject([{ amount: 3100 }])
})

test('détecte une panne d’Internet même si le Wi-Fi reste actif', async ({ page, context }) => {
    await openPos(page)
    await expect(product(page, 'Riz au poulet')).toBeEnabled()
    await cutSupabase(context)
    await expect(page.getByText(OFFLINE)).toBeVisible({ timeout: 30_000 })
    expect(await page.evaluate(() => navigator.onLine)).toBe(true)

    await context.unroute(`${MOCK_URL}/**`)
    await expect(page.getByText(OFFLINE)).toHaveCount(0, { timeout: 12_000 })
})

test('sans Internet, la caisse se rouvre avec son panier, ne vend rien, puis reprend seule', async ({ page, context, mockState }) => {
    await openPos(page)
    await serviceWorkerReady(page)
    await product(page, 'Riz au poulet').click()
    await chooseTakeaway(page)
    await cartSaved(page, 1)

    await context.setOffline(true)
    await page.reload()
    await expect(page.getByText(OFFLINE)).toBeVisible()
    await expect(page.getByText('Resto Test')).toBeVisible()
    await product(page, 'Jus de mangue').click()
    await expect(cart(page).getByText(/^3\s100 FDJ$/)).toBeVisible()
    await expect(button(page, 'Cuisine')).toBeDisabled()
    await expect(button(page, 'Encaisser')).toBeDisabled()
    await cartSaved(page, 2)

    // Fermeture puis réouverture, toujours sans Internet.
    await page.close()
    const reopened = await context.newPage()
    await reopened.goto('/pos')
    await expect(cart(reopened).getByText(/^3\s100 FDJ$/)).toBeVisible()
    expect((await mockState()).orders).toEqual([])

    await context.setOffline(false)
    await expect(reopened.getByText(OFFLINE)).toHaveCount(0, { timeout: 15_000 })
    await payCash(reopened)
    await expect(reopened.getByText('Commande #1 encaissée')).toBeVisible()
    expect((await mockState()).orders).toMatchObject([{ total: 3100, status: 'PAID' }])
})

test('sans Internet, l’écran client fonctionne aussi', async ({ page, context }) => {
    await openPos(page)
    await serviceWorkerReady(page)
    await context.setOffline(true)
    await page.reload()
    await expect(product(page, 'Riz au poulet')).toBeEnabled()

    const display = await context.newPage()
    await display.goto('/pos/customer-display')
    await expect(display.getByRole('heading', { name: 'Resto Test' })).toBeVisible()
    await product(page, 'Riz au poulet').click()
    await expect(display.getByRole('listitem').getByText('Riz au poulet')).toBeVisible()
})

test('la déconnexion efface tout : hors connexion, la caisse ne se rouvre plus', async ({ page, context }) => {
    await openPos(page)
    await serviceWorkerReady(page)
    await product(page, 'Riz au poulet').click()
    await cartSaved(page, 1)

    await page.goto('/dashboard')
    await page.getByRole('button', { name: 'Déconnexion' }).click()
    await expect(page).toHaveURL(/\/login$/)
    expect(await readLocal(page)).toEqual({ register: [], carts: {} })

    await context.setOffline(true)
    await page.goto('/pos')
    await expect(page.getByRole('heading', { name: 'Pas de connexion Internet' })).toBeVisible()
    await expect(page.getByText('Riz au poulet')).toHaveCount(0)
})

test('une vente à vérifier survit à la déconnexion, et seul son vendeur la retrouve', async ({ page, context, mockState }) => {
    await signIn(page, 'serveur@test.local')
    await product(page, 'Jus de mangue').click()
    await chooseTakeaway(page)
    await loseNextResponse(context, 'rpc/create_order')
    await button(page, 'Cuisine').click()
    await expect(cart(page).getByText(/Réponse du serveur non reçue/)).toBeVisible()
    await page.getByRole('button', { name: 'Déconnexion' }).click()
    await expect(page).toHaveURL(/\/login$/)
    await expect.poll(async () => (await readLocal(page)).register).toEqual([])

    // Le collègue qui prend la caisse n'en voit rien, et sa déconnexion ne l'efface pas non plus.
    await openPos(page)
    await expect(cart(page).getByText('Cliquez sur un produit')).toBeVisible()
    await product(page, 'Riz au poulet').click()
    await cartSaved(page, 1)
    await page.goto('/dashboard')
    await page.getByRole('button', { name: 'Déconnexion' }).click()
    await expect(page).toHaveURL(/\/login$/)
    await expect.poll(async () => Object.keys((await readLocal(page)).carts)).toEqual([IDS.waiterProfile])

    await signIn(page, 'serveur@test.local')
    await button(page, 'Vérifier la commande').click()
    await expect(page.getByText('Commande #1 envoyée')).toBeVisible()
    expect((await mockState()).orders).toHaveLength(1)
})

test('un autre restaurant sur la même caisse ne voit ni le panier ni le catalogue du premier', async ({ page, context }) => {
    await openPos(page)
    await serviceWorkerReady(page)
    await product(page, 'Riz au poulet').click()
    await cartSaved(page, 1)

    // Session expirée, sans déconnexion volontaire.
    await context.clearCookies()
    await login(page, 'autre@test.local')
    await page.goto('/pos')
    await expect(page.getByText('Autre Resto')).toBeVisible()
    await expect(product(page, 'Thé')).toBeEnabled()
    await expect(cart(page).getByText('Cliquez sur un produit')).toBeVisible()
    await expect.poll(async () => JSON.stringify((await readLocal(page)).register)).toContain('Autre Resto')
    expect(JSON.stringify((await readLocal(page)).register)).not.toContain('Riz au poulet')

    await context.setOffline(true)
    await page.reload()
    await expect(product(page, 'Thé')).toBeEnabled()
    await expect(page.getByText('Riz au poulet')).toHaveCount(0)

    // Le premier vendeur, lui, retrouve son panier.
    await context.setOffline(false)
    await context.clearCookies()
    await openPos(page)
    await expect(cart(page).getByText('Riz au poulet')).toBeVisible()
})
