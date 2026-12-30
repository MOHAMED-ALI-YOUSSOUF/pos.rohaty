import type { Page } from '@playwright/test'
import { button, cart, expect, login, OFFLINE, openPos, product, serviceWorkerReady, simulateQz, sql, test, usePrinter } from './fixtures'
import { IDS } from './ids'

/** Caisse tactile : tout se fait au doigt, sans clavier. Et le tiroir-caisse s'ouvre quand il faut. */

test.use({ hasTouch: true })

const dialog = (page: Page) => page.getByRole('dialog')
const key = (page: Page, name: string) => page.getByRole('group', { name: 'Pavé numérique' }).getByRole('button', { name, exact: true })
async function press(page: Page, keys: string[]) { for (const name of keys) await key(page, name).tap() }
/** Un riz à emporter, au doigt. */
async function fillCart(page: Page) {
    await product(page, 'Riz au poulet').tap()
    await button(page, 'Sélectionner table').tap()
    await dialog(page).getByRole('button', { name: 'À emporter' }).tap()
}

test('une vente entière au doigt : quantité, remise, espèces', async ({ page, mockState }) => {
    await openPos(page)
    await fillCart(page)
    await cart(page).getByRole('button', { name: 'Quantité de Riz au poulet : 1' }).tap()
    await expect(dialog(page).getByRole('button', { name: 'Valider' })).toBeDisabled()
    await press(page, ['1', '2'])
    await dialog(page).getByRole('button', { name: 'Valider' }).tap()
    await expect(cart(page).getByText(/^27\s600 FDJ$/).last()).toBeVisible()

    await button(page, 'Remise').tap()
    await dialog(page).getByRole('button', { name: 'Montant' }).tap()
    await press(page, ['6', '00'])
    await dialog(page).getByRole('button', { name: 'Appliquer' }).tap()

    await button(page, 'Encaisser').tap()
    const received = dialog(page).getByRole('spinbutton')
    // Le clavier de l'appareil ne doit pas recouvrir la caisse.
    await expect(received).toHaveAttribute('inputmode', 'none')
    await dialog(page).getByRole('button', { name: 'Exact' }).tap()
    await expect(received).toHaveValue('27000')
    await dialog(page).getByRole('button', { name: /^30\s000$/ }).tap()
    await expect(dialog(page).getByText(/^3\s000 FDJ$/)).toBeVisible()
    await press(page, ['Effacer', 'Effacer', 'Effacer', 'Effacer', 'Effacer'])
    await expect(dialog(page).getByRole('button', { name: 'Confirmer l’encaissement' })).toBeDisabled()
    await press(page, ['2', '8', '00', '0'])
    await expect(dialog(page).getByText(/^1\s000 FDJ$/)).toBeVisible()
    await dialog(page).getByRole('button', { name: 'Confirmer l’encaissement' }).tap()
    await expect(page.getByText('Commande #1 encaissée')).toBeVisible()

    const { orders, order_items, payments } = await mockState()
    expect(order_items).toMatchObject([{ quantity: 12, total: 27600 }])
    expect(orders).toMatchObject([{ subtotal: 27600, discount: 600, total: 27000 }])
    expect(payments).toMatchObject([{ received_amount: 28000, change_amount: 1000 }])
})

test('pavé et clavier se mélangent : la touche Entrée ne répète pas le dernier appui', async ({ page }) => {
    await openPos(page)
    await fillCart(page)
    await button(page, 'Encaisser').click()
    const received = dialog(page).getByRole('spinbutton')
    await received.click()
    await key(page, '5').click()
    await page.keyboard.press('Enter')
    await page.keyboard.type('00')
    await key(page, '0').click()
    await expect(received).toHaveValue('5000')
})

test('une commande en attente et une sortie de caisse, au doigt', async ({ page, mockState }) => {
    await openPos(page)
    await fillCart(page)
    await button(page, 'Cuisine').tap()
    await button(page, 'Encaisser').tap()
    await cart(page).getByRole('button', { name: /^3\s000$/ }).tap()
    await button(page, 'Encaisser').tap()
    await expect(page.getByText('Commande #1 payée')).toBeVisible()

    await page.getByRole('button', { name: 'Sortie' }).tap()
    await press(page, ['1', '5', '00'])
    await dialog(page).getByPlaceholder(/Achat pain/).fill('Pain')
    await dialog(page).getByRole('button', { name: 'Retirer de la caisse' }).tap()
    await expect(page.getByText(/Sortie de 1\s500 FDJ enregistrée/)).toBeVisible()
    const { payments, cash_movements } = await mockState()
    expect(payments).toMatchObject([{ received_amount: 3000, change_amount: 700 }])
    expect(cash_movements).toMatchObject([{ amount: 1500 }])
})

test('tous les boutons de la caisse se touchent sans viser', async ({ page }) => {
    await openPos(page)
    const smallButtons = () => page.locator('header button, main button, aside button').evaluateAll((nodes) => nodes
        .filter((node) => node.checkVisibility() && node.getBoundingClientRect().height < 44)
        .map((node) => `${node.textContent || node.getAttribute('aria-label')} : ${Math.round(node.getBoundingClientRect().height)} px`))
    await fillCart(page)
    expect(await smallButtons(), 'panier').toEqual([])
    await button(page, 'Cuisine').tap()
    await expect(button(page, 'Annuler')).toBeVisible()
    expect(await smallButtons(), 'commandes').toEqual([])
    await button(page, 'Encaisser').tap()
    // Encaisser une commande en attente : le pavé et la monnaie se voient sans défiler.
    await expect(key(page, 'Effacer')).toBeInViewport({ ratio: 1 })
    await expect(cart(page).getByText('Rendu')).toBeInViewport({ ratio: 1 })
    expect(await smallButtons(), 'encaissement').toEqual([])
})

test('un message de réussite n’arrête pas le doigt, même sur la caisse rouverte sans Internet', async ({ page, context }) => {
    await openPos(page)
    await expect(page.getByText('Caisse 1')).toBeVisible()
    await serviceWorkerReady(page)
    for (const online of [true, false]) {
        if (!online) {
            await context.setOffline(true)
            await page.reload()
            await expect(page.getByText(OFFLINE)).toBeVisible()
        }
        await fillCart(page)
        await button(page, 'Cuisine').tap()
        const message = page.locator('[data-sonner-toast]').filter({ hasText: /^Commande .* (envoyée|gardée hors connexion)$/ })
        await expect(message).toHaveCSS('pointer-events', 'none')
        await page.getByRole('banner').getByRole('button', { name: 'Nouvelle' }).tap()
    }
})

for (const [name, width, height] of [['caisse 1366 × 768', 1366, 768], ['caisse 1024 × 768', 1024, 768], ['téléphone', 375, 667]] as const) {
    test(`${name} : les fenêtres tiennent à l’écran et leurs boutons sont assez grands`, async ({ page, request }) => {
        // Le cas le plus haut : tous les modes de paiement, avec une remise.
        await sql(request, `update restaurants set enabled_payment_methods = '{CASH,DMONEY,WAAFI,CARD,CAC_PAY,SABA_PAY,DAHABPLUS,EXIM_PAY,OTHER}'`)
        await page.setViewportSize({ width, height })
        await openPos(page)
        await product(page, 'Riz au poulet').tap()
        const openCart = page.getByRole('banner').getByRole('button', { name: '1', exact: true })
        if (width < 1024) await openCart.tap()

        const check = async (step: string) => {
            // La fenêtre s'ouvre en s'agrandissant : attendre sa taille finale.
            await dialog(page).evaluate((node) => Promise.all(node.getAnimations().map(({ finished }) => finished)))
            const box = (await dialog(page).boundingBox())!
            expect(box.x, step).toBeGreaterThanOrEqual(0)
            expect(box.y, step).toBeGreaterThanOrEqual(0)
            expect(box.x + box.width, step).toBeLessThanOrEqual(width)
            expect(box.y + box.height, step).toBeLessThanOrEqual(height)
            expect(await dialog(page).evaluate((node) => node.scrollWidth <= node.clientWidth), `${step} : rien ne dépasse`).toBe(true)
            for (const pad of await page.getByRole('group', { name: 'Pavé numérique' }).getByRole('button').all()) expect((await pad.boundingBox())!.height).toBeGreaterThanOrEqual(44)
            return dialog(page).evaluate((node) => node.scrollHeight <= node.clientHeight)
        }
        await button(page, 'Remise').tap()
        await check('remise')
        await dialog(page).getByRole('button', { name: '10 %' }).tap()
        await dialog(page).getByRole('button', { name: 'Appliquer' }).tap()
        await button(page, 'Sélectionner table').tap()
        await dialog(page).getByRole('button', { name: 'À emporter' }).tap()
        await button(page, 'Encaisser').tap()
        // Sur une caisse, tout se voit sans défiler. Sur un téléphone, la fenêtre défile.
        const whole = await check('encaissement')
        if (width >= 1024) expect(whole).toBe(true)
        await page.keyboard.press('Escape')
        await page.getByRole('button', { name: 'Sortie' }).tap()
        await check('sortie')
    })
}

const DRAWER = '\x1Bp\x00\x19\x78'
const confirmPayment = (page: Page) => dialog(page).getByRole('button', { name: 'Confirmer l’encaissement' }).tap()

test('le tiroir s’ouvre pour les espèces et les sorties de caisse, jamais pour un autre paiement', async ({ page, context, request }) => {
    await usePrinter(request)
    await sql(request, `update restaurants set cash_drawer = true where id = '${IDS.restaurant}'`)
    const qz = await simulateQz(context)
    await openPos(page)
    await fillCart(page)
    await button(page, 'Encaisser').tap()
    await dialog(page).getByRole('button', { name: 'Exact' }).tap()
    await confirmPayment(page)
    await expect.poll(() => qz.printed).toHaveLength(1)
    // Une seule demande à QZ Tray : le tiroir puis le ticket.
    expect(qz.printed[0]).toMatch(/TICKET CLIENT/)
    expect(qz.printed[0].startsWith(`\x1B@${DRAWER}`)).toBe(true)

    await button(page, 'Nouvelle').tap()
    await fillCart(page)
    await button(page, 'Encaisser').tap()
    await dialog(page).getByRole('button', { name: 'Waafi' }).tap()
    await confirmPayment(page)
    await expect.poll(() => qz.printed).toHaveLength(2)
    expect(qz.printed[1]).not.toContain('\x1Bp')

    await page.getByRole('button', { name: 'Sortie' }).tap()
    await press(page, ['5', '00'])
    await dialog(page).getByPlaceholder(/Achat pain/).fill('Pain')
    await dialog(page).getByRole('button', { name: 'Retirer de la caisse' }).tap()
    await expect.poll(() => qz.printed).toHaveLength(3)
    expect(qz.printed[2]).toContain(DRAWER)
    expect(qz.printed[2]).not.toMatch(/[A-Z]{3}/)
})

test('le tiroir s’ouvre même si le ticket, en arabe, doit passer par le navigateur', async ({ page, context, request }) => {
    await usePrinter(request)
    await sql(request, 'update restaurants set cash_drawer = true')
    await sql(request, `update products set name = 'قهوة' where id = '${IDS.rice}'`)
    const qz = await simulateQz(context)
    await openPos(page)
    await product(page, 'قهوة').tap()
    await button(page, 'Sélectionner table').tap()
    await dialog(page).getByRole('button', { name: 'À emporter' }).tap()
    await button(page, 'Encaisser').tap()
    await dialog(page).getByRole('button', { name: 'Exact' }).tap()
    const ticket = page.waitForEvent('popup')
    await confirmPayment(page)
    await expect((await ticket).getByText('Ticket client')).toBeVisible()
    await expect.poll(() => qz.printed).toEqual([expect.stringContaining(DRAWER)])
})

test('le gérant déclare le tiroir et l’essaie dans les paramètres', async ({ page, context, request, mockState }) => {
    await usePrinter(request)
    const qz = await simulateQz(context)
    await login(page)
    await page.goto('/dashboard/settings')
    await expect(page.getByRole('button', { name: 'Ouvrir le tiroir' })).toHaveCount(0)
    await page.getByRole('switch', { name: /Tiroir-caisse branché/ }).tap()
    await page.getByRole('button', { name: 'Ouvrir le tiroir' }).tap()
    await expect(page.getByText('Ouverture du tiroir demandée')).toBeVisible()
    expect(qz.printed).toEqual([expect.stringContaining(DRAWER)])
    await page.getByRole('button', { name: 'Enregistrer les imprimantes' }).tap()
    await expect(page.getByText('Imprimantes enregistrées')).toBeVisible()
    expect((await mockState()).restaurants.find(({ id }) => id === IDS.restaurant)).toMatchObject({ cash_drawer: true, receipt_printer_name: 'Imprimante de test' })
})
