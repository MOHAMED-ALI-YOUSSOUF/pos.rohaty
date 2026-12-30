import type { Page } from '@playwright/test'
import { cart, expect, openPos, product, test } from './fixtures'

async function openDisplay(page: Page) {
    await page.getByRole('button', { name: 'Écran client' }).click()
    return openDisplayFromDialog(page)
}
async function openDisplayFromDialog(page: Page) {
    const popup = page.waitForEvent('popup')
    await page.getByRole('dialog').getByRole('button', { name: 'Ouvrir l’écran client' }).click()
    const display = await popup
    await expect(display.getByRole('heading', { name: 'Resto Test' })).toBeVisible()
    return display
}

const closeDialog = (page: Page) => page.keyboard.press('Escape')

test('l’écran client suit le panier jusqu’au paiement, puis revient à l’accueil', async ({ page }) => {
    await openPos(page)
    const display = await openDisplay(page)
    await expect(display.getByText('Bienvenue chez')).toBeVisible()
    await closeDialog(page)

    await product(page, 'Riz au poulet').click()
    await product(page, 'Riz au poulet').click()
    await product(page, 'Jus de mangue').click()
    const rice = display.getByRole('listitem').filter({ hasText: 'Riz au poulet' })
    await expect(rice).toContainText('2 ×')
    await expect(rice).toContainText(/2\s300 FDJ l’unité/)
    await expect(rice).toContainText(/4\s600 FDJ/)
    await expect(display.getByRole('definition').last()).toHaveText(/^5\s400 FDJ$/)
    // Ni remise ni taxe configurées : ces lignes n'apparaissent pas.
    await expect(display.getByText(/Remise|Taxes/)).toHaveCount(0)

    await cart(page).getByRole('button', { name: 'Sélectionner table' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'À emporter' }).click()
    await cart(page).getByRole('button', { name: 'Encaisser' }).click()
    await page.getByRole('dialog').getByRole('spinbutton').fill('6000')
    await expect(display.getByText('Paiement confirmé')).toHaveCount(0)
    await page.getByRole('dialog').getByRole('button', { name: 'Confirmer l’encaissement' }).click()

    await expect(display.getByRole('heading', { name: 'Paiement confirmé' })).toBeVisible()
    await expect(display.getByText(/Reçu 6\s000 FDJ, rendu 600 FDJ/)).toBeVisible()
    await expect(display.getByText('Merci et à bientôt !')).toBeVisible()
    await expect(display.getByText('Bienvenue chez')).toBeVisible({ timeout: 12_000 })
})

test('l’écran client suit une commande en attente à encaisser', async ({ page }) => {
    await openPos(page)
    await product(page, 'Jus de mangue').click()
    await cart(page).getByRole('button', { name: 'Sélectionner table' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Table 1' }).click()
    const kitchenTicket = page.waitForEvent('popup')
    await cart(page).getByRole('button', { name: 'Cuisine' }).click()
    await (await kitchenTicket).close()
    const display = await openDisplay(page)
    await closeDialog(page)

    await cart(page).getByRole('button', { name: 'Encaisser' }).click()
    await expect(display.getByRole('listitem')).toContainText('Jus de mangue')

    // « Nouvelle » quitte l'encaissement : le client ne voit plus cette commande.
    await page.getByRole('banner').getByRole('button', { name: 'Nouvelle' }).click()
    await expect(display.getByText('Bienvenue chez')).toBeVisible()

    await page.getByRole('banner').getByRole('button', { name: 'Commandes' }).click()
    await cart(page).getByRole('button', { name: 'Encaisser' }).click()
    await cart(page).getByRole('button', { name: 'Waafi' }).click()
    await cart(page).getByRole('button', { name: 'Encaisser' }).click()
    await expect(display.getByRole('heading', { name: 'Paiement confirmé' })).toBeVisible()
})

test('un écran client rechargé retrouve la commande ; une caisse fermée l’efface', async ({ page }) => {
    await openPos(page)
    await product(page, 'Riz au poulet').click()
    const display = await openDisplay(page)
    await expect(display.getByRole('listitem')).toHaveCount(1)

    await display.reload()
    await expect(display.getByRole('listitem')).toHaveCount(1)

    await page.close()
    await expect(display.getByText('Bienvenue chez')).toBeVisible()
})

test('fenêtre client fermée en pleine vente : la caisse continue, et la fenêtre rouverte retrouve la commande', async ({ page, mockState }) => {
    await openPos(page)
    const display = await openDisplay(page)
    await closeDialog(page)
    await product(page, 'Riz au poulet').click()
    await expect(display.getByRole('listitem')).toHaveCount(1)
    await display.close()

    await product(page, 'Jus de mangue').click()
    await expect(cart(page).getByText('Jus de mangue')).toBeVisible()
    // Le plein écran d'une fenêtre fermée ne peut rien donner : la caisse propose de la rouvrir.
    await page.getByRole('button', { name: 'Écran client' }).click()
    await page.getByRole('button', { name: 'Mettre en plein écran' }).click()
    await expect(page.getByRole('button', { name: 'Mettre en plein écran' })).toHaveCount(0)
    const reopened = await openDisplayFromDialog(page)
    await expect(reopened.getByRole('listitem')).toHaveCount(2)
    await closeDialog(page)
    await reopened.close()

    await cart(page).getByRole('button', { name: 'Sélectionner table' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'À emporter' }).click()
    await cart(page).getByRole('button', { name: 'Encaisser' }).click()
    await page.getByRole('dialog').getByRole('spinbutton').fill('5000')
    await page.getByRole('dialog').getByRole('button', { name: 'Confirmer l’encaissement' }).click()
    await expect.poll(async () => (await mockState()).orders).toMatchObject([{ status: 'PAID', total: 3100 }])
})

test('défile jusqu’au dernier produit ajouté sur un petit écran', async ({ page }) => {
    await openPos(page)
    const display = await openDisplay(page)
    await display.setViewportSize({ width: 800, height: 190 })
    await closeDialog(page)
    await product(page, 'Riz au poulet').click()
    await product(page, 'Jus de mangue').click()
    await expect(display.getByText('Jus de mangue')).toBeInViewport({ ratio: 1 })
    await expect(display.getByText('Riz au poulet')).not.toBeInViewport({ ratio: 1 })
})

test('l’écran client est en lecture seule et exige une connexion', async ({ page, browser }) => {
    await openPos(page)
    const display = await openDisplay(page)
    await expect(display.getByRole('button')).toHaveText(['Plein écran'])
    await expect(display.getByRole('link')).toHaveCount(0)

    const visitor = await (await browser.newContext()).newPage()
    await visitor.goto('/pos/customer-display')
    await expect(visitor).toHaveURL(/\/login$/)
    await visitor.context().close()
})

test('passe en plein écran depuis la caisse', async ({ page }) => {
    await openPos(page)
    const display = await openDisplay(page)
    // La fenêtre s'affiche un instant avant d'écouter la caisse : un clic trop rapide est à refaire.
    await expect(async () => {
        await page.getByRole('button', { name: 'Mettre en plein écran' }).click()
        await expect.poll(() => display.evaluate(() => document.fullscreenElement !== null), { timeout: 1500 }).toBe(true)
    }).toPass({ timeout: 10_000 })
    await expect(display.getByRole('button', { name: 'Plein écran' })).toBeHidden()
})

test('place la fenêtre sur le second écran quand le navigateur le permet', async ({ page }) => {
    await page.addInitScript(() => {
        const main = { availLeft: 0, availTop: 0, availWidth: 1366, availHeight: 728 }
        const second = { availLeft: 1366, availTop: 0, availWidth: 1024, availHeight: 600 }
        Object.defineProperty(window.screen, 'isExtended', { value: true })
        Object.assign(window, {
            getScreenDetails: async () => ({ screens: [main, second], currentScreen: main }),
            open: (...args: string[]) => { Object.assign(window, { openedWith: args }); return window },
        })
    })
    await openPos(page)
    await page.getByRole('button', { name: 'Écran client' }).click()
    await page.getByRole('button', { name: 'Ouvrir l’écran client' }).click()
    await expect(page.getByRole('status')).toContainText('second écran')
    expect(await page.evaluate(() => (window as unknown as { openedWith: string[] }).openedWith)).toEqual([
        '/pos/customer-display', 'rohaty-customer-display', 'popup,left=1366,top=0,width=1024,height=600',
    ])
})

test('explique quoi faire quand le navigateur bloque la fenêtre', async ({ page }) => {
    await page.addInitScript(() => { window.open = () => null })
    await openPos(page)
    await page.getByRole('button', { name: 'Écran client' }).click()
    await page.getByRole('button', { name: 'Ouvrir l’écran client' }).click()
    await expect(page.getByRole('status')).toContainText('Autorisez les fenêtres pop-up')
})

test('la caisse vend normalement sans BroadcastChannel', async ({ page, mockState }) => {
    await page.addInitScript(() => { Reflect.deleteProperty(window, 'BroadcastChannel') })
    await openPos(page)
    await product(page, 'Jus de mangue').click()
    await cart(page).getByRole('button', { name: 'Sélectionner table' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Table 1' }).click()
    await cart(page).getByRole('button', { name: 'Cuisine' }).click()
    await expect(page.getByText('Commande #1 envoyée')).toBeVisible()
    expect((await mockState()).orders).toHaveLength(1)
})
