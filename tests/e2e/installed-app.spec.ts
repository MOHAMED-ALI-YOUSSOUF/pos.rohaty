import type { BrowserContext, Page } from '@playwright/test'
import { button, cart, cartSaved, chooseTakeaway, expect, OFFLINE, openPos, payCash, product, readLocal, serviceWorkerReady, test } from './fixtures'

/** La caisse telle qu'on l'installe : un navigateur complet, avec son profil gardé sur le disque. */

// Ouvrir et fermer plusieurs fois un navigateur entier prend du temps, surtout avec Edge.
test.describe.configure({ timeout: 90_000 })

/** Nombre de ventes à envoyer. La caisse recharge sa page au retour d'Internet : relire si cela tombe au même moment. */
async function waiting(page: Page): Promise<number> {
    try {
        return (await readLocal(page)).sales.length
    } catch (error) {
        if (!String(error).includes('navigation')) throw error
        await page.waitForLoadState()
        return waiting(page)
    }
}
async function sellRice(page: Page) {
    if (await button(page, 'Nouvelle').isVisible()) await button(page, 'Nouvelle').click()
    await product(page, 'Riz au poulet').click()
    await chooseTakeaway(page)
    await payCash(page)
}
/** Tout s'arrête d'un coup, sans que la page puisse finir quoi que ce soit : panne, courant coupé. */
async function crash(context: BrowserContext, page: Page) {
    const closed = context.waitForEvent('close')
    const browser = await context.newCDPSession(page)
    browser.send('Browser.crash').catch(() => {})
    await closed
}

test('lancée comme une application, sans barre d’adresse, la caisse vend et ouvre l’écran client', async ({ installedApp, mockState }) => {
    const context = await installedApp.start()
    await openPos(context.pages()[0])
    await serviceWorkerReady(context.pages()[0])
    await context.close()

    const page = (await installedApp.start({ asApp: '/pos' })).pages()[0]
    await expect(product(page, 'Riz au poulet')).toBeVisible()
    expect(await page.evaluate(() => matchMedia('(display-mode: standalone)').matches)).toBe(true)

    await page.getByRole('button', { name: 'Écran client' }).click()
    const popup = page.waitForEvent('popup')
    await page.getByRole('dialog').getByRole('button', { name: 'Ouvrir l’écran client' }).click()
    const display = await popup
    await page.keyboard.press('Escape')
    await sellRice(page)
    await expect(display.getByRole('heading', { name: 'Paiement confirmé' })).toBeVisible()
    expect((await mockState()).orders).toMatchObject([{ status: 'PAID', total: 2300 }])
})

test('ordinateur arrêté net pendant une coupure : la vente et le panier restent, et rien n’est compté deux fois', async ({ installedApp, mockState }) => {
    // La veille : le navigateur met jusqu'à 30 secondes à écrire la session sur le disque.
    const setup = await installedApp.start()
    await openPos(setup.pages()[0])
    await expect(setup.pages()[0].getByText('Caisse 1')).toBeVisible()
    await serviceWorkerReady(setup.pages()[0])
    await setup.close()

    const first = await installedApp.start()
    const register = first.pages()[0]
    await register.goto('/pos')
    await expect(register.getByText('Caisse 1')).toBeVisible()
    await first.setOffline(true)
    await expect(register.getByText(OFFLINE)).toBeVisible()
    await sellRice(register)
    await expect(register.getByText('Commande C1-001 encaissée hors connexion')).toBeVisible()
    await button(register, 'Nouvelle').click()
    await product(register, 'Jus de mangue').click()
    await cartSaved(register, 1)
    await crash(first, register)

    // Rallumée, toujours sans Internet.
    const second = await installedApp.start({ offline: true })
    const reopened = second.pages()[0]
    await reopened.goto('/pos')
    await expect(reopened.getByText(/1 vente à envoyer/)).toBeVisible()
    await expect(cart(reopened).getByText('Jus de mangue')).toBeVisible()
    await chooseTakeaway(reopened)
    await payCash(reopened)
    await expect(reopened.getByText('Commande C1-002 encaissée hors connexion')).toBeVisible()
    await second.close()

    // Rallumée le lendemain, Internet revenu : personne ne se reconnecte, tout part seul.
    const morning = (await installedApp.start()).pages()[0]
    await morning.goto('/pos')
    await expect(morning.getByText('2 ventes hors connexion envoyées')).toBeVisible()
    await expect.poll(() => waiting(morning)).toBe(0)
    const { orders, payments } = await mockState()
    expect(orders).toMatchObject([{ offline_number: 'C1-001', status: 'PAID', total: 2300 }, { offline_number: 'C1-002', status: 'PAID', total: 800 }])
    expect(payments).toHaveLength(2)
})

test('longue coupure : 150 ventes partent dans l’ordre, une seule fois, même si Internet se coupe encore', async ({ page, context, mockState }) => {
    await openPos(page)
    await expect(page.getByText('Caisse 1')).toBeVisible()
    await serviceWorkerReady(page)
    await context.setOffline(true)
    await expect(page.getByText(OFFLINE)).toBeVisible()
    await sellRice(page)
    await expect(page.getByText('Commande C1-001 encaissée hors connexion')).toBeVisible()
    // Les 149 suivantes, copiées de la première : les faire à l'écran n'apprendrait rien de plus.
    await page.evaluate(() => new Promise<void>((resolve, reject) => {
        const opening = indexedDB.open('rohaty-pos')
        opening.onsuccess = () => {
            const transaction = opening.result.transaction('sales', 'readwrite')
            const store = transaction.objectStore('sales')
            store.getAll().onsuccess = ({ target }) => {
                const sale = (target as IDBRequest).result[0]
                delete sale.sequence // donné par la base locale
                for (let number = 2; number <= 150; number++) {
                    const id = crypto.randomUUID()
                    const label = `C1-${String(number).padStart(3, '0')}`
                    store.add({ ...sale, id, orderId: id, label, ticket: { ...sale.ticket, id, offline_number: label } })
                }
            }
            transaction.oncomplete = () => { opening.result.close(); resolve() }
            transaction.onerror = () => reject(transaction.error)
        }
    }))
    await page.reload()
    await expect(page.getByText(/150 ventes à envoyer/)).toBeVisible()

    await context.setOffline(false)
    await expect.poll(() => waiting(page), { timeout: 30_000, intervals: [20] }).toBeLessThan(140)
    await context.setOffline(true)
    await page.waitForTimeout(500)
    expect(await waiting(page)).toBeGreaterThan(0)
    await context.setOffline(false)

    await expect.poll(() => waiting(page), { timeout: 60_000 }).toBe(0)
    const { orders, payments } = await mockState()
    // Les numéros officiels suivent ceux des tickets : le serveur a reçu les ventes dans l'ordre.
    const received = orders.sort((a, b) => Number(a.order_number) - Number(b.order_number))
    expect(received.map(({ offline_number }) => offline_number)).toEqual(Array.from({ length: 150 }, (_, i) => `C1-${String(i + 1).padStart(3, '0')}`))
    expect(payments).toHaveLength(150)

    // La caisse vend aussitôt, en ligne.
    await expect(page.getByText(OFFLINE)).toHaveCount(0)
    await sellRice(page)
    await expect(page.getByText('Commande #151 encaissée')).toBeVisible()
})
