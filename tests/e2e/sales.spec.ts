import type { Page } from '@playwright/test'
import { MOCK_URL } from '../../playwright.config'
import { button, cart, chooseTakeaway, expect, loseNextResponse, openPos, payCash, product, sql, test } from './fixtures'
import { IDS } from './ids'

/** Vente en une seule opération : jamais de doublon, jamais de commande à moitié enregistrée. */

async function prepareSale(page: Page) {
    await openPos(page)
    await product(page, 'Riz au poulet').click()
    await chooseTakeaway(page)
}

/** Une commande en cuisine, affichée dans la liste « À encaisser ». */
async function sendToKitchen(page: Page) {
    await openPos(page)
    await product(page, 'Jus de mangue').click()
    await button(page, 'Sélectionner table').click()
    await page.getByRole('dialog').getByRole('button', { name: 'Table 1' }).click()
    await button(page, 'Cuisine').click()
    await expect(cart(page).getByText('#1')).toBeVisible()
}

async function openOrders(page: Page) {
    await openPos(page)
    await page.getByRole('banner').getByRole('button', { name: 'Commandes' }).click()
    await expect(cart(page).getByText('#1')).toBeVisible()
}

async function payWithWaafi(page: Page) {
    await button(page, 'Encaisser').click()
    await button(page, 'Waafi').click()
    await button(page, 'Encaisser').click()
}

test('réponse perdue après l’enregistrement : la vérification retrouve la vente, sans doublon', async ({ page, context, mockState }) => {
    await prepareSale(page)
    await loseNextResponse(context, 'rpc/create_order')
    await payCash(page)
    await expect(cart(page).getByText(/Réponse du serveur non reçue/)).toBeVisible()
    expect((await mockState()).orders).toHaveLength(1)

    // Le panier est figé : la vente à vérifier ne peut pas changer.
    await expect(product(page, 'Jus de mangue')).toBeDisabled()
    await expect(cart(page).getByPlaceholder(/Note/)).toBeDisabled()
    await expect(button(page, 'À emporter')).toBeDisabled()
    await expect(button(page, 'Encaisser')).toHaveCount(0)

    const ticket = page.waitForEvent('popup')
    await button(page, 'Vérifier la commande').click()
    await expect((await ticket).getByText('Ticket client')).toBeVisible()
    await expect(page.getByText('Commande #1 encaissée')).toBeVisible()
    const { orders, order_items, payments } = await mockState()
    expect([orders.length, order_items.length, payments.length]).toEqual([1, 1, 1])

    // La caisse repart normalement avec une autre vente.
    await page.getByRole('banner').getByRole('button', { name: 'Nouvelle' }).click()
    await expect(cart(page).getByText('Cliquez sur un produit')).toBeVisible()
    await product(page, 'Jus de mangue').click()
    await chooseTakeaway(page)
    await payCash(page)
    await expect(page.getByText('Commande #2 encaissée')).toBeVisible()
})

test('demande perdue avant le serveur : la vérification enregistre la vente', async ({ page, context, mockState }) => {
    await prepareSale(page)
    await context.route(`${MOCK_URL}/rest/v1/rpc/create_order`, (route) => route.abort(), { times: 1 })
    await payCash(page)
    await expect(cart(page).getByText(/Réponse du serveur non reçue/)).toBeVisible()
    expect((await mockState()).orders).toEqual([])

    await button(page, 'Vérifier la commande').click()
    await expect(page.getByText('Commande #1 encaissée')).toBeVisible()
    expect((await mockState()).payments).toMatchObject([{ amount: 2300, method: 'CASH' }])
})

test('une session expirée pendant la vérification ne libère pas la vente : elle est peut-être déjà enregistrée', async ({ page, context, mockState }) => {
    await prepareSale(page)
    await loseNextResponse(context, 'rpc/create_order')
    await payCash(page)
    await expect(cart(page).getByText(/Réponse du serveur non reçue/)).toBeVisible()

    await context.route(`${MOCK_URL}/rest/v1/rpc/create_order`, (route) => route.fulfill({
        status: 401, headers: { 'access-control-allow-origin': '*' }, json: { code: 'PGRST303', message: 'JWT expired' },
    }), { times: 1 })
    await button(page, 'Vérifier la commande').click()
    await expect(page.getByText('Session expirée. Reconnectez-vous pour continuer.')).toBeVisible()
    await expect(button(page, 'Vérifier la commande')).toBeEnabled()
    await expect(product(page, 'Jus de mangue')).toBeDisabled()

    await button(page, 'Vérifier la commande').click()
    await expect(page.getByText('Commande #1 encaissée')).toBeVisible()
    expect((await mockState()).orders).toHaveLength(1)
})

test('prix modifié ailleurs : vente refusée, panier mis à jour, puis encaissé au bon prix', async ({ page, request, mockState }) => {
    await prepareSale(page)
    await sql(request, `update products set price = 2500 where id = '${IDS.rice}'`)
    await payCash(page)
    await expect(page.getByText('Vente non enregistrée : un prix a changé (Riz au poulet).')).toBeVisible()
    await expect(page.getByText(/des prix ou des produits ont changé/)).toBeVisible()
    await expect(cart(page).getByText(/^2\s500 FDJ$/).last()).toBeVisible()
    expect((await mockState()).orders).toEqual([])

    await payCash(page)
    await expect(page.getByText('Commande #1 encaissée')).toBeVisible()
    expect((await mockState()).payments).toMatchObject([{ amount: 2500, change_amount: 7500 }])
})

test('la vente se corrige aussi dans un second onglet, dont le panier n’est pas conservé', async ({ page, context, request, mockState }) => {
    await openPos(page)
    await product(page, 'Jus de mangue').click()
    const second = await context.newPage()
    await second.goto('/pos')
    await expect(second.getByText(/déjà ouverte dans un autre onglet/)).toBeVisible()
    await product(second, 'Riz au poulet').click()
    await chooseTakeaway(second)
    await sql(request, `update products set price = 2500 where id = '${IDS.rice}'`)
    await payCash(second)
    await expect(cart(second).getByText(/^2\s500 FDJ$/).last()).toBeVisible()
    await payCash(second)
    await expect(second.getByText('Commande #1 encaissée')).toBeVisible()
    expect((await mockState()).orders).toMatchObject([{ total: 2500 }])
})

test('deux caisses sur la même commande : une seule encaisse', async ({ page, otherRegister, mockState }) => {
    await sendToKitchen(page)
    const other = await otherRegister.newPage()
    await openOrders(other)

    await payWithWaafi(page)
    await expect(page.getByText('Commande #1 payée')).toBeVisible()
    await payWithWaafi(other)
    await expect(other.getByText('Cette commande est déjà payée.')).toBeVisible()
    await expect(cart(other).getByText('Payées (récentes)')).toBeVisible()
    await expect(other.getByText('Commande #1 payée')).toHaveCount(0)
    expect((await mockState()).payments).toHaveLength(1)
})

test('une commande annulée sur une caisse n’est plus encaissable sur l’autre, et inversement', async ({ page, otherRegister, mockState }) => {
    await sendToKitchen(page)
    const other = await otherRegister.newPage()
    await openOrders(other)

    await button(page, 'Annuler').click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Confirmer' }).click()
    await expect(page.getByText('Commande #1 annulée')).toBeVisible()
    await payWithWaafi(other)
    await expect(other.getByText('Cette commande a été annulée.')).toBeVisible()

    const { orders, payments } = await mockState()
    expect(orders).toMatchObject([{ status: 'CANCELLED' }])
    expect(payments).toEqual([])
})

test('réponse perdue en encaissant une commande en attente : recommencer ne paie pas deux fois', async ({ page, context, mockState }) => {
    await sendToKitchen(page)
    await loseNextResponse(context, 'rpc/pay_order')
    await payWithWaafi(page)
    await expect(page.getByText(/Appuyez de nouveau sur « Encaisser »/)).toBeVisible()
    expect((await mockState()).payments).toHaveLength(1)

    await button(page, 'Encaisser').click()
    await expect(page.getByText('Commande #1 payée')).toBeVisible()
    expect((await mockState()).payments).toMatchObject([{ method: 'WAAFI', amount: 800 }])
})

test('réponse perdue sur une sortie de caisse : valider de nouveau ne la compte pas deux fois', async ({ page, context, mockState }) => {
    await openPos(page)
    await loseNextResponse(context, 'cash_movements*')
    await page.getByRole('button', { name: 'Sortie' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('spinbutton').fill('2000')
    await dialog.getByPlaceholder(/Achat pain/).fill('Achat pain')
    await dialog.getByRole('button', { name: 'Retirer de la caisse' }).click()
    await expect(page.getByText(/ne sera comptée qu’une fois/)).toBeVisible()
    await dialog.getByRole('button', { name: 'Retirer de la caisse' }).click()
    await expect(page.getByText(/Sortie de 2\s000 FDJ enregistrée/)).toBeVisible()
    expect((await mockState()).cash_movements).toHaveLength(1)

    // La même sortie, saisie une seconde fois exprès, compte bien.
    await page.getByRole('button', { name: 'Sortie' }).click()
    await dialog.getByRole('spinbutton').fill('2000')
    await dialog.getByPlaceholder(/Achat pain/).fill('Achat pain')
    await dialog.getByRole('button', { name: 'Retirer de la caisse' }).click()
    await expect.poll(async () => (await mockState()).cash_movements).toHaveLength(2)
})

test('un restaurant qui n’accepte pas les espèces encaisse avec son premier mode de paiement', async ({ page, request, mockState }) => {
    await sql(request, `update restaurants set enabled_payment_methods = '{WAAFI}'`)
    await prepareSale(page)
    await button(page, 'Encaisser').click()
    await page.getByRole('dialog').getByRole('button', { name: 'Confirmer l’encaissement' }).click()
    await expect(page.getByText('Commande #1 encaissée')).toBeVisible()
    expect((await mockState()).payments).toMatchObject([{ method: 'WAAFI', amount: 2300 }])
})

test('une caisse qui n’a pas reçu son numéro au démarrage le redemande, puis signe ses ventes', async ({ page, mockState }) => {
    await page.route('**/rest/v1/rpc/register_terminal', (route) => route.abort(), { times: 1 })
    await prepareSale(page)
    await expect(page.getByText('Caisse 1')).toBeVisible({ timeout: 15_000 })
    await payCash(page)
    await expect(page.getByText('Commande #1 encaissée')).toBeVisible()

    const { terminals, orders } = await mockState()
    expect(terminals).toHaveLength(1)
    expect(orders).toMatchObject([{ terminal_id: terminals[0].id }])
})

test('se déconnecter d’une caisse ne déconnecte pas les autres caisses du même compte', async ({ page, otherRegister }) => {
    await openPos(page)
    const other = await otherRegister.newPage()
    await openPos(other)

    await page.goto('/dashboard')
    await page.getByRole('button', { name: 'Déconnexion' }).click()
    await expect(page).toHaveURL(/\/login$/)
    // La session est bien fermée ici : revenir sur la caisse demande de se connecter.
    await page.goto('/pos')
    await expect(page).toHaveURL(/\/login$/)

    // L'autre caisse rouvre et vend, sans se reconnecter.
    await other.reload()
    await product(other, 'Riz au poulet').click()
    await chooseTakeaway(other)
    await payCash(other)
    await expect(other.getByText('Commande #1 encaissée')).toBeVisible()
})

test('chaque caisse a son numéro, le garde après une déconnexion et signe ses ventes', async ({ page, otherRegister, mockState }) => {
    await openPos(page)
    await expect(page.getByText('Caisse 1')).toBeVisible()
    const other = await otherRegister.newPage()
    await openPos(other)
    await expect(other.getByText('Caisse 2')).toBeVisible()

    await page.goto('/dashboard')
    await page.getByRole('button', { name: 'Déconnexion' }).click()
    await expect(page).toHaveURL(/\/login$/)
    await prepareSale(page)
    await expect(page.getByText('Caisse 1')).toBeVisible()
    await payCash(page)
    await expect(page.getByText('Commande #1 encaissée')).toBeVisible()

    const { terminals, orders, payments } = await mockState()
    expect(terminals).toMatchObject([{ number: 1 }, { number: 2 }])
    expect(orders).toMatchObject([{ terminal_id: terminals[0].id }])
    expect(payments).toMatchObject([{ terminal_id: terminals[0].id }])
})
