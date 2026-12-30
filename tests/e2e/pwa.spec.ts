import type { Page } from '@playwright/test'
import { expect, openPos, product, test } from './fixtures'

/** Attend que le Service Worker contrôle la page. */
const serviceWorkerReady = (page: Page) => page.waitForFunction(() => navigator.serviceWorker.controller !== null)

/** Tout ce que le Service Worker a gardé sur l'appareil : adresse et contenu. */
const readCaches = (page: Page) => page.evaluate(async () => {
    const entries: { path: string; body: string }[] = []
    for (const name of await caches.keys()) {
        const cache = await caches.open(name)
        for (const request of await cache.keys()) {
            const response = await cache.match(request)
            entries.push({ path: new URL(request.url).pathname, body: await response!.text() })
        }
    }
    return entries
})

test('Chrome et Edge jugent la caisse installable', async ({ page, context }) => {
    await openPos(page)
    const browser = await context.newCDPSession(page)
    const manifest = await browser.send('Page.getAppManifest')
    expect(manifest.errors).toEqual([])
    expect(JSON.parse(manifest.data!)).toMatchObject({ name: 'Rohaty POS', start_url: '/pos', display: 'standalone' })

    const { installabilityErrors } = await browser.send('Page.getInstallabilityErrors')
    // Les navigateurs de test sont en navigation privée : c'est le seul motif de refus admis.
    expect(installabilityErrors.map(({ errorId }) => errorId).filter((id) => id !== 'in-incognito')).toEqual([])
})

test('les icônes du manifeste existent aux tailles annoncées', async ({ page, request }) => {
    const manifest = await (await request.get('/manifest.webmanifest')).json()
    await page.goto('/offline')
    for (const { src, sizes } of manifest.icons) {
        const size = await page.evaluate(async (url) => {
            const image = new Image()
            image.src = url
            await image.decode()
            return `${image.naturalWidth}x${image.naturalHeight}`
        }, src)
        expect(size).toBe(sizes)
    }
})

test('le menu public ne propose pas d’installer la caisse', async ({ page }) => {
    await page.goto('/resto-test')
    await expect(page.getByText('Resto Test').first()).toBeVisible()
    await expect(page.locator('link[rel=manifest]')).toHaveCount(0)
})

test('hors connexion, le tableau de bord affiche la page de secours puis revient seul', async ({ page, context }) => {
    await openPos(page)
    await serviceWorkerReady(page)

    await context.setOffline(true)
    await page.goto('/dashboard')
    await expect(page.getByRole('heading', { name: 'Pas de connexion Internet' })).toBeVisible()
    await expect(page).toHaveURL(/\/dashboard$/)
    await Promise.all([page.waitForEvent('load'), page.getByRole('button', { name: 'Réessayer' }).click()])
    await expect(page.getByRole('heading', { name: 'Pas de connexion Internet' })).toBeVisible()

    // Sans aucune action du vendeur.
    await context.setOffline(false)
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible({ timeout: 15_000 })
})

test('ouverte directement, la page hors ligne ne se recharge pas en boucle', async ({ page }) => {
    await page.clock.install()
    await page.goto('/offline')
    let reloads = 0
    page.on('load', () => { reloads++ })
    await page.clock.runFor(30_000)
    await page.waitForTimeout(1000)
    expect(reloads).toBe(0)
})

test('le cache du Service Worker ne contient aucune donnée du restaurant', async ({ page }) => {
    await openPos(page)
    await serviceWorkerReady(page)
    await page.reload()
    await page.goto('/dashboard')
    await page.goto('/pos')

    const entries = await readCaches(page)
    expect(entries.map(({ path }) => path).filter((path) => !path.startsWith('/_next/static/'))).toEqual(['/offline'])
    expect(entries.filter(({ body }) => /Resto Test|Riz au poulet|Caissier Test/.test(body))).toEqual([])
})

test('propose la nouvelle version entre deux ventes, sans jamais couper une vente', async ({ page, context }) => {
    // Caisse restée ouverte sur l'ancienne version pendant qu'une nouvelle est publiée.
    const chunks = '**/_next/static/**/*.js'
    await context.route(chunks, async (route) => {
        // Seule la page est ancienne : le Service Worker, lui, met en cache les vrais fichiers.
        if (route.request().serviceWorker()) return route.fallback()
        const response = await route.fetch()
        const body = (await response.text()).replace(/(type:"page-version",version:)"\d+"/, '$1"ancienne"')
        await route.fulfill({ response, body })
    })
    await openPos(page)
    await serviceWorkerReady(page)
    const update = page.getByRole('button', { name: 'Mettre à jour' })
    const order = page.getByRole('complementary').last()

    await product(page, 'Riz au poulet').click()
    await page.evaluate(async () => {
        const registration = await navigator.serviceWorker.register('/sw.js?deploiement=2')
        while (registration.waiting?.state !== 'installed') await new Promise((resolve) => setTimeout(resolve, 50))
    })
    await page.waitForTimeout(500)
    await expect(update).toHaveCount(0)
    await expect(order.getByText('Riz au poulet')).toBeVisible()

    await order.locator('button:has(.lucide-trash-2)').click()
    await expect(update).toBeVisible()

    // La page rechargée est à jour : l'ancien Service Worker s'efface sans rien demander.
    await context.unroute(chunks)
    await Promise.all([page.waitForEvent('load'), update.click()])
    await expect(product(page, 'Riz au poulet')).toBeVisible()
    await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.ready).waiting === null)).toBe(true)
    await expect(update).toHaveCount(0)
})

test('propose l’installation quand le navigateur le permet', async ({ page }) => {
    await openPos(page)
    const install = page.getByRole('button', { name: 'Installer' })
    await expect(install).toHaveCount(0)

    await page.evaluate(() => {
        const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
            prompt: async () => { document.title = 'installation demandée' },
        })
        window.dispatchEvent(event)
    })
    // Sur un petit téléphone, le bouton ne doit pas recouvrir le logo.
    await page.setViewportSize({ width: 360, height: 640 })
    const logo = await page.getByRole('banner').locator('.bg-primary').first().boundingBox()
    expect((await install.boundingBox())!.x).toBeGreaterThanOrEqual(logo!.x + logo!.width)
    await install.click()
    await expect(page).toHaveTitle('installation demandée')
    await expect(install).toHaveCount(0)
})
