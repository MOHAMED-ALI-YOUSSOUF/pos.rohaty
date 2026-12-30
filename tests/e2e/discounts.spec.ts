import type { APIRequestContext, Page } from '@playwright/test'
import {
    button, cart, cartSaved, chooseTakeaway, expect, login, OFFLINE, openPos, payCash, product, readLocal, serviceWorkerReady, signIn, simulateQz, sql, test, usePrinter,
} from './fixtures'
import { IDS } from './ids'

/** Remises : accordées au bon plafond, justes partout, avec ou sans Internet. */

const dialog = (page: Page) => page.getByRole('dialog')
/** Un riz à emporter : 2 300 FDJ. */
async function fillCart(page: Page) {
    await product(page, 'Riz au poulet').click()
    await chooseTakeaway(page)
}
async function giveDiscount(page: Page, value: string, kind: 'Pourcentage' | 'Montant' = 'Pourcentage') {
    await button(page, 'Remise').click()
    await dialog(page).getByRole('button', { name: kind }).click()
    await dialog(page).getByRole('spinbutton').fill(value)
    await dialog(page).getByRole('button', { name: 'Appliquer' }).click()
    await expect(dialog(page)).toHaveCount(0)
}
/** Le compte de test devient un caissier, avec ce plafond. */
async function openAsCashier(page: Page, request: APIRequestContext, limit: number) {
    await sql(request, `update profiles set role = 'CASHIER' where id = '${IDS.profile}'`)
    await setLimit(request, limit)
    await signIn(page, 'caisse@test.local')
    await expect(page.getByText('Resto Test')).toBeVisible()
}
const setLimit = (request: APIRequestContext, limit: number) => sql(request, `update restaurants set cashier_discount_limit = ${limit} where id = '${IDS.restaurant}'`)

test('le gérant accorde une remise : panier, écran client, ticket et historique disent le même total', async ({ page, context, request, mockState }) => {
    await usePrinter(request)
    const qz = await simulateQz(context)
    await openPos(page)
    await page.getByRole('button', { name: 'Écran client' }).click()
    const popup = page.waitForEvent('popup')
    await dialog(page).getByRole('button', { name: 'Ouvrir l’écran client' }).click()
    const display = await popup
    await page.keyboard.press('Escape')

    await fillCart(page)
    await giveDiscount(page, '10')
    await expect(cart(page).getByText(/^−230 FDJ$/)).toBeVisible()
    await expect(cart(page).getByText(/^2\s070 FDJ$/)).toBeVisible()
    await expect(display.getByText('Remise')).toBeVisible()
    await expect(display.getByRole('definition').last()).toHaveText(/^2\s070 FDJ$/)

    // Un pourcentage suit le panier.
    await product(page, 'Riz au poulet').click()
    await expect(cart(page).getByText(/^4\s140 FDJ$/)).toBeVisible()

    await button(page, 'Encaisser').click()
    await expect(dialog(page).getByText(/4\s600 FDJ moins 460 FDJ de remise/)).toBeVisible()
    await dialog(page).getByRole('spinbutton').fill('5000')
    await expect(dialog(page).getByText(/^860 FDJ$/)).toBeVisible()
    await dialog(page).getByRole('button', { name: 'Confirmer l’encaissement' }).click()
    await expect(page.getByText('Commande #1 encaissée')).toBeVisible()

    const { orders, payments } = await mockState()
    expect(orders).toMatchObject([{ subtotal: 4600, discount: 460, total: 4140, discount_by: IDS.profile }])
    expect(payments).toMatchObject([{ amount: 4140, received_amount: 5000, change_amount: 860 }])
    await expect.poll(() => qz.printed[0]).toMatch(/Sous-total +4 600 FDJ[^]*Remise +-460 FDJ[^]*TOTAL +4 140 FDJ[^]*Rendu +860 FDJ/)

    await page.goto('/dashboard')
    await expect(page.getByText(/Remises déduites : 460 FDJ/)).toBeVisible()
    await page.goto('/dashboard/orders')
    await expect(page.getByRole('row', { name: /#1/ })).toContainText(/4\s140 FDJ.*Remise 460 FDJ, Caissier Test/)
})

test('le caissier reste sous son plafond, à l’écran comme sur le serveur', async ({ page, request, mockState }) => {
    await openAsCashier(page, request, 10)
    await fillCart(page)
    await button(page, 'Remise').click()
    await expect(dialog(page).getByRole('button', { name: '10 %' })).toBeVisible()
    await expect(dialog(page).getByRole('button', { name: '20 %' })).toHaveCount(0)
    await dialog(page).getByRole('spinbutton').fill('11')
    await expect(dialog(page).getByRole('alert')).toHaveText('Maximum : 10 %')
    await expect(dialog(page).getByRole('button', { name: 'Appliquer' })).toBeDisabled()
    await dialog(page).getByRole('button', { name: 'Montant' }).click()
    await dialog(page).getByRole('spinbutton').fill('231')
    await expect(dialog(page).getByRole('alert')).toHaveText('Maximum : 230 FDJ')
    await dialog(page).getByRole('spinbutton').fill('230')
    await dialog(page).getByRole('button', { name: 'Appliquer' }).click()

    // Le gérant baisse le plafond pendant la vente : le serveur refuse, le panier reste.
    await setLimit(request, 5)
    await payCash(page)
    await expect(page.getByText('Vente non enregistrée : la remise dépasse votre plafond (5 %).')).toBeVisible()
    expect((await mockState()).orders).toEqual([])
    await button(page, 'Remise').click()
    await expect(dialog(page).getByRole('button', { name: '10 %' })).toHaveCount(0)
    await dialog(page).getByRole('button', { name: '5 %' }).click()
    await dialog(page).getByRole('button', { name: 'Appliquer' }).click()
    await payCash(page)
    await expect(page.getByText('Commande #1 encaissée')).toBeVisible()
    expect((await mockState()).orders).toMatchObject([{ discount: 115, total: 2185 }])
})

test('sans plafond réglé, un caissier ne voit pas les remises ; le gérant les autorise dans les paramètres', async ({ page, otherRegister, request }) => {
    await login(page)
    await page.goto('/dashboard/settings')
    const limit = page.getByLabel(/Remise maximale d’un caissier/)
    await expect(limit).toHaveValue('0')

    // Le compte désactivé redevient caissier, sur une autre caisse.
    const other = await otherRegister.newPage()
    await sql(request, `update profiles set is_active = true where id = '${IDS.disabledProfile}'`)
    await signIn(other, 'desactive@test.local')
    await product(other, 'Riz au poulet').click()
    await expect(button(other, 'Encaisser')).toBeVisible()
    await expect(button(other, 'Remise')).toHaveCount(0)

    await limit.fill('101')
    await expect(page.getByRole('button', { name: 'Enregistrer le plafond' })).toBeDisabled()
    await limit.fill('15')
    await page.getByRole('button', { name: 'Enregistrer le plafond' }).click()
    await expect(page.getByText('Plafond des remises enregistré')).toBeVisible()
    await other.reload()
    await expect(button(other, 'Remise')).toBeVisible()
})

test('la remise survit à un rechargement, mais pas à un panier vidé', async ({ page }) => {
    await openPos(page)
    await fillCart(page)
    await giveDiscount(page, '300', 'Montant')
    await cartSaved(page, 1)
    await page.reload()
    await expect(cart(page).getByText(/^2\s000 FDJ$/)).toBeVisible()

    await cart(page).getByRole('button', { name: 'Retirer Riz au poulet' }).click()
    await product(page, 'Riz au poulet').click()
    await expect(cart(page).getByText(/^−/)).toHaveCount(0)
    await giveDiscount(page, '50')
    await button(page, 'Remise').click()
    await dialog(page).getByRole('button', { name: 'Retirer la remise' }).click()
    await expect(cart(page).getByText(/^−/)).toHaveCount(0)
})

test('une commande en attente reçoit sa remise à l’encaissement', async ({ page, mockState }) => {
    await openPos(page)
    await fillCart(page)
    await button(page, 'Cuisine').click()
    await expect(cart(page).getByText('#1')).toBeVisible()
    await button(page, 'Encaisser').click()
    await giveDiscount(page, '300', 'Montant')
    await button(page, 'Waafi').click()
    await button(page, 'Encaisser').click()
    await expect(page.getByText('Commande #1 payée')).toBeVisible()
    const { orders, payments } = await mockState()
    expect(orders).toMatchObject([{ subtotal: 2300, discount: 300, total: 2000, status: 'PAID', discount_by: IDS.profile }])
    expect(payments).toMatchObject([{ method: 'WAAFI', amount: 2000 }])
})

test('le gérant peut offrir une commande', async ({ page, mockState }) => {
    await openPos(page)
    await fillCart(page)
    await button(page, 'Remise').click()
    await dialog(page).getByRole('button', { name: '100 %' }).click()
    await dialog(page).getByRole('button', { name: 'Appliquer' }).click()
    await button(page, 'Encaisser').click()
    await dialog(page).getByRole('button', { name: 'Confirmer l’encaissement' }).click()
    await expect(page.getByText('Commande #1 encaissée')).toBeVisible()
    const { orders, payments } = await mockState()
    expect(orders).toMatchObject([{ discount: 2300, total: 0, status: 'PAID' }])
    expect(payments).toMatchObject([{ amount: 0, change_amount: 0 }])
})

test('sans Internet, les remises sont gardées, envoyées, et signalées si le plafond a baissé', async ({ page, context, request, mockState }) => {
    await openAsCashier(page, request, 10)
    await expect(page.getByText('Caisse 1')).toBeVisible()
    await serviceWorkerReady(page)
    await context.setOffline(true)
    await expect(page.getByText(OFFLINE)).toBeVisible()

    // Une vente remisée tout de suite, une autre à l'encaissement.
    await fillCart(page)
    await giveDiscount(page, '10')
    await payCash(page)
    await expect(page.getByText('Commande C1-001 encaissée hors connexion')).toBeVisible()
    await button(page, 'Nouvelle').click()
    await fillCart(page)
    await button(page, 'Cuisine').click()
    await expect(page.getByText('Commande C1-002 gardée hors connexion')).toBeVisible()
    await button(page, 'Encaisser').click()
    await giveDiscount(page, '100', 'Montant')
    await button(page, 'Waafi').click()
    const ticket = context.waitForEvent('page')
    await button(page, 'Encaisser').click()
    await expect((await ticket).locator('.ticket')).toContainText(/Remise\s*-100 FDJ\s*TOTAL\s*2\s200 FDJ/)
    expect((await readLocal(page)).sales).toMatchObject([{ discount: 230, total: 2070 }, { discount: 0, total: 2300 }, { discount: 100, total: 2200, method: 'WAAFI' }])

    await setLimit(request, 5)
    await context.setOffline(false)
    await expect.poll(async () => (await readLocal(page)).sales, { timeout: 25_000 }).toEqual([])
    const { orders, payments, sync_operations } = await mockState()
    expect(orders).toMatchObject([{ discount: 230, total: 2070, status: 'PAID' }, { discount: 100, total: 2200, status: 'PAID' }])
    expect(payments).toMatchObject([{ amount: 2070 }, { amount: 2200 }])
    expect(sync_operations.map(({ needs_review }) => needs_review)).toEqual([true, false, false])

    await sql(request, `update profiles set role = 'OWNER' where id = '${IDS.profile}'`)
    await page.goto('/dashboard')
    await expect(page.getByText('Remise au-delà du plafond du vendeur : 230 sur 2300. La remise a été gardée.')).toBeVisible()
})
