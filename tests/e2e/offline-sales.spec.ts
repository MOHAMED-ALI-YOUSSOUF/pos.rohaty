import type { APIRequestContext, BrowserContext, Page, WebSocketRoute } from '@playwright/test'
import { MOCK_URL } from '../../playwright.config'
import {
    button, cart, chooseTakeaway, expect, login, loseNextResponse, OFFLINE, openPos, payCash, product, readLocal, serviceWorkerReady, signIn, sql, test,
} from './fixtures'
import { IDS } from './ids'

/** Ventes sans Internet : gardées sur la caisse, envoyées une seule fois, jamais perdues. */

const SYNC = `${MOCK_URL}/rest/v1/rpc/sync_sale`

/** Caisse prête à vendre sans Internet : elle a son numéro et ses fichiers. */
async function openReadyPos(page: Page) {
    await openPos(page)
    await expect(page.getByText('Caisse 1')).toBeVisible()
    await serviceWorkerReady(page)
}
async function goOffline(page: Page, context: BrowserContext) {
    await context.setOffline(true)
    await expect(page.getByText(OFFLINE)).toBeVisible()
}
async function goOnline(page: Page, context: BrowserContext) {
    await context.setOffline(false)
    await expect(page.getByText(OFFLINE)).toHaveCount(0, { timeout: 20_000 })
}
/** Un riz à emporter dans le panier. */
async function fillCart(page: Page) {
    if (await button(page, 'Nouvelle').isVisible()) await button(page, 'Nouvelle').click()
    await product(page, 'Riz au poulet').click()
    await chooseTakeaway(page)
}
const waiting = async (page: Page) => (await readLocal(page)).sales
/** Encaisse la première commande de la liste. */
async function payFirstOrder(page: Page, method = 'Espèces') {
    await button(page, 'Encaisser').first().click()
    await button(page, method).click()
    if (method === 'Espèces') await cart(page).getByRole('spinbutton').fill('5000')
    await button(page, 'Encaisser').click()
}
/** Encaisse le panier avec un moyen électronique. */
async function payWith(page: Page, method: string) {
    await button(page, 'Encaisser').click()
    await page.getByRole('dialog').getByRole('button', { name: method, exact: true }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Confirmer l’encaissement' }).click()
}

test('une vente en espèces sans Internet est gardée, puis envoyée une seule fois', async ({ page, context, mockState }) => {
    await openReadyPos(page)
    await goOffline(page, context)
    await fillCart(page)
    await payCash(page)
    await expect(page.getByText('Commande C1-001 encaissée hors connexion')).toBeVisible()
    await expect(page.getByText(/1 vente à envoyer au retour d’Internet/)).toBeVisible()
    await expect(cart(page).getByText('C1-001')).toBeVisible()
    expect(await waiting(page)).toMatchObject([{ label: 'C1-001', total: 2300, method: 'CASH', received: 10000, restaurantId: IDS.restaurant, sellerId: IDS.profile }])
    expect((await readLocal(page)).carts).toEqual({})
    expect((await mockState()).orders).toEqual([])

    // Une seconde vente prend le numéro suivant.
    await fillCart(page)
    await payCash(page)
    await expect(page.getByText('Commande C1-002 encaissée hors connexion')).toBeVisible()

    await goOnline(page, context)
    await expect(page.getByText('2 ventes hors connexion envoyées')).toBeVisible()
    await expect.poll(() => waiting(page)).toEqual([])
    const { orders, payments, order_items, sync_operations, terminals } = await mockState()
    expect(orders).toMatchObject([
        { offline_number: 'C1-001', status: 'PAID', total: 2300, terminal_id: terminals[0].id, created_by: IDS.profile },
        { offline_number: 'C1-002', status: 'PAID', total: 2300 },
    ])
    expect(payments).toMatchObject([{ method: 'CASH', amount: 2300, received_amount: 10000, change_amount: 7700 }, { method: 'CASH' }])
    expect(order_items).toHaveLength(2)
    expect(sync_operations).toMatchObject([{ issues: [], needs_review: false }, { issues: [], needs_review: false }])
    await expect(cart(page).getByText('(ticket C1-001)')).toBeVisible()
})

test('caisse rouverte sans Internet : elle vend, survit à une fermeture et envoie tout au retour', async ({ page, context, mockState }) => {
    await openReadyPos(page)
    await context.setOffline(true)
    await page.reload()
    await expect(page.getByText(OFFLINE)).toBeVisible()
    await fillCart(page)
    await payCash(page)
    await expect(page.getByText('Commande C1-001 encaissée hors connexion')).toBeVisible()
    await page.close()

    const reopened = await context.newPage()
    await reopened.goto('/pos')
    await expect(reopened.getByText(/1 vente à envoyer/)).toBeVisible()
    await expect(cart(reopened).getByText('Cliquez sur un produit')).toBeVisible()
    await fillCart(reopened)
    await button(reopened, 'Cuisine').click()
    await expect(reopened.getByText('Commande C1-002 gardée hors connexion')).toBeVisible()

    await goOnline(reopened, context)
    await expect.poll(() => waiting(reopened), { timeout: 15_000 }).toEqual([])
    expect((await mockState()).orders).toMatchObject([{ offline_number: 'C1-001', status: 'PAID' }, { offline_number: 'C1-002', status: 'SENT_TO_KITCHEN' }])
    expect((await mockState()).payments).toHaveLength(1)
})

test('une commande en cuisine, en ligne ou non, s’encaisse sans Internet par tout moyen', async ({ page, context, mockState }) => {
    await openReadyPos(page)
    await fillCart(page)
    await button(page, 'Cuisine').click()
    await expect(page.getByText('Commande #1 envoyée')).toBeVisible()
    await expect.poll(async () => (await readLocal(page)).openOrders).toHaveLength(1)

    await goOffline(page, context)
    await fillCart(page)
    await button(page, 'Cuisine').click()
    await expect(page.getByText('Commande C1-001 gardée hors connexion')).toBeVisible()

    // La plus récente d'abord : C1-001, puis #1.
    for (const [label, method] of [['C1-001', 'Espèces'], ['#1', 'Waafi']]) {
        await payFirstOrder(page, method)
        await expect(page.getByText(`Commande ${label} payée hors connexion`)).toBeVisible()
    }
    await expect(cart(page).getByText('Aucune')).toBeVisible()
    expect(await waiting(page)).toHaveLength(3)

    await goOnline(page, context)
    await expect.poll(() => waiting(page)).toEqual([])
    const { orders, payments } = await mockState()
    expect(orders).toMatchObject([{ order_number: 1, status: 'PAID', offline_number: null }, { status: 'PAID', offline_number: 'C1-001' }])
    expect(payments).toHaveLength(2)
    expect(payments).toContainEqual(expect.objectContaining({ order_id: orders[0].id, method: 'WAAFI', amount: 2300, received_amount: 2300, change_amount: 0 }))
    expect(payments).toContainEqual(expect.objectContaining({ order_id: orders[1].id, method: 'CASH', received_amount: 5000, change_amount: 2700 }))
})

test('tous les paiements du restaurant sont acceptés sans Internet, et eux seuls', async ({ page, context, request, mockState }) => {
    await sql(request, `update restaurants set enabled_payment_methods = '{WAAFI,DMONEY,CARD}'`)
    await openReadyPos(page)
    await goOffline(page, context)
    const methods = [['D-Money', 'DMONEY'], ['Waafi', 'WAAFI'], ['Carte', 'CARD']]
    for (const [label] of methods) {
        await fillCart(page)
        await button(page, 'Encaisser').click()
        const dialog = page.getByRole('dialog')
        await expect(dialog.getByRole('button', { name: 'Espèces' })).toHaveCount(0)
        await dialog.getByRole('button', { name: label, exact: true }).click()
        // La caisse ne vérifie pas ce paiement : le vendeur, si.
        await expect(dialog.getByText(/assurez-vous que le client a bien reçu la confirmation/)).toBeVisible()
        await dialog.getByRole('button', { name: 'Confirmer l’encaissement' }).click()
        await expect(cart(page).getByRole('listitem').filter({ hasText: label })).toBeVisible()
    }
    expect(await waiting(page)).toMatchObject(methods.map(([, method]) => ({ method, received: 2300 })))

    await goOnline(page, context)
    await expect.poll(() => waiting(page)).toEqual([])
    const { orders, payments, sync_operations } = await mockState()
    expect(orders).toMatchObject(methods.map(() => ({ status: 'PAID', total: 2300 })))
    expect(payments).toMatchObject(methods.map(([, method]) => ({ method, amount: 2300, received_amount: 2300, change_amount: 0 })))
    expect(sync_operations).toMatchObject(methods.map(([, method]) => ({ method, needs_review: false })))
})

test('sans Internet, une commande ne peut pas être annulée', async ({ page, context }) => {
    await openReadyPos(page)
    await fillCart(page)
    await button(page, 'Cuisine').click()
    await expect(page.getByText('Commande #1 envoyée')).toBeVisible()
    await goOffline(page, context)
    await expect(button(page, 'Annuler')).toBeDisabled()
})

test('réponse perdue pendant l’envoi : la vente repart et n’est comptée qu’une fois', async ({ page, context, mockState }) => {
    await openReadyPos(page)
    await goOffline(page, context)
    await fillCart(page)
    await payCash(page)
    await expect(page.getByText(/encaissée hors connexion/)).toBeVisible()

    await loseNextResponse(context, 'rpc/sync_sale')
    await goOnline(page, context)
    await expect.poll(async () => (await mockState()).orders).toHaveLength(1)
    await expect(page.getByText('Vente C1-001 envoyée')).toBeVisible({ timeout: 20_000 })
    expect(await waiting(page)).toEqual([])
    const { orders, payments, sync_operations } = await mockState()
    expect([orders.length, payments.length, sync_operations.length]).toEqual([1, 1, 1])
})

test('vente en ligne sans réponse, puis coupure : elle continue hors connexion sans doublon', async ({ page, context, mockState }) => {
    await openReadyPos(page)
    await fillCart(page)
    await loseNextResponse(context, 'rpc/create_order')
    await payCash(page)
    await expect(cart(page).getByText(/Réponse du serveur non reçue/)).toBeVisible()

    await goOffline(page, context)
    await button(page, 'Continuer hors connexion').click()
    await expect(page.getByText('Commande C1-001 encaissée hors connexion')).toBeVisible()

    await goOnline(page, context)
    await expect.poll(() => waiting(page)).toEqual([])
    const { orders, payments, sync_operations } = await mockState()
    expect(orders).toMatchObject([{ order_number: 1, status: 'PAID', offline_number: 'C1-001' }])
    expect(payments).toHaveLength(1)
    expect(sync_operations).toMatchObject([{ issues: [], needs_review: false }])
})

for (const arrived of [true, false]) {
    test(`paiement Waafi sans réponse, puis coupure : compté une seule fois, premier envoi ${arrived ? 'reçu' : 'perdu'}`, async ({ page, context, mockState }) => {
        await openReadyPos(page)
        await fillCart(page)
        if (arrived) await loseNextResponse(context, 'rpc/create_order')
        else await context.route(`${MOCK_URL}/rest/v1/rpc/create_order`, (route) => route.abort())
        await payWith(page, 'Waafi')
        await expect(cart(page).getByText(/Réponse du serveur non reçue/)).toBeVisible()

        await goOffline(page, context)
        await button(page, 'Continuer hors connexion').click()
        await expect(page.getByText('Commande C1-001 encaissée hors connexion')).toBeVisible()

        await goOnline(page, context)
        await expect.poll(() => waiting(page)).toEqual([])
        expect(await mockState()).toMatchObject({
            orders: [{ status: 'PAID', offline_number: 'C1-001' }], payments: [{ method: 'WAAFI', amount: 2300 }], sync_operations: [{ issues: [] }],
        })
    })
}

test('payée ailleurs pendant la coupure : rien n’est écrasé, le gérant vérifie', async ({ page, context, otherRegister, mockState }) => {
    await openReadyPos(page)
    await fillCart(page)
    await button(page, 'Cuisine').click()
    await expect(page.getByText('Commande #1 envoyée')).toBeVisible()
    await expect.poll(async () => (await readLocal(page)).openOrders).toHaveLength(1)
    await goOffline(page, context)

    const other = await otherRegister.newPage()
    await openPos(other)
    await other.getByRole('button', { name: 'Commandes' }).click()
    await button(other, 'Encaisser').click()
    await button(other, 'Waafi').click()
    await button(other, 'Encaisser').click()
    await expect(other.getByText('Commande #1 payée')).toBeVisible()

    await payFirstOrder(page, 'Waafi')
    await expect(page.getByText('Commande #1 payée hors connexion')).toBeVisible()
    await goOnline(page, context)
    await expect(page.getByText(/déjà payée sur une autre caisse. Le client a peut-être payé pour rien/)).toBeVisible()
    expect((await mockState()).payments).toMatchObject([{ method: 'WAAFI', amount: 2300 }])

    await page.goto('/dashboard')
    await expect(page.getByText('À vérifier : 1 vente hors connexion')).toBeVisible()
    await expect(page.getByText(/2\s300 FDJ reçus \(Waafi\) alors que la commande était déjà payée/)).toBeVisible()
    await page.getByRole('button', { name: 'Marquer comme vérifiée' }).click()
    await expect(page.getByText(/À vérifier/)).toHaveCount(0)
    expect((await mockState()).sync_operations).toMatchObject([{ needs_review: false, reviewed_by: IDS.profile }])
})

test('prix modifié pendant la coupure : le prix encaissé est gardé et signalé', async ({ page, context, request, mockState }) => {
    await openReadyPos(page)
    await goOffline(page, context)
    await fillCart(page)
    await payCash(page)
    await expect(page.getByText(/encaissée hors connexion/)).toBeVisible()
    await sql(request, `update products set price = 2500 where id = '${IDS.rice}'`)

    await goOnline(page, context)
    await expect.poll(async () => (await mockState()).orders).toMatchObject([{ total: 2300, status: 'PAID' }])
    await page.goto('/dashboard/orders')
    await expect(page.getByText(/Riz au poulet \(2300 au lieu de 2500\)/)).toBeVisible()
    await expect(page.getByRole('cell', { name: /#1\s*C1-001/ })).toBeVisible()
    await expect(page.getByText(/Reçue à/)).toBeVisible()
})

test('un autre restaurant sur la même caisse n’envoie jamais les ventes du premier', async ({ page, context, mockState }) => {
    await openReadyPos(page)
    await goOffline(page, context)
    await fillCart(page)
    await payCash(page)
    await expect(page.getByText(/encaissée hors connexion/)).toBeVisible()

    // Session expirée pendant la coupure ; un autre restaurant se connecte.
    await page.goto('about:blank')
    await context.clearCookies()
    await context.setOffline(false)
    const attempts: string[] = []
    page.on('request', (request) => { if (request.url() === SYNC) attempts.push(request.url()) })
    await login(page, 'autre@test.local')
    await page.goto('/pos')
    await expect(page.getByText('Autre Resto')).toBeVisible()
    await expect(page.getByText(/ventes d’un autre restaurant attendent/)).toBeVisible()
    expect(await waiting(page)).toHaveLength(1)
    expect(attempts).toEqual([])
    expect((await mockState()).orders).toEqual([])

    await context.clearCookies()
    await openPos(page)
    await expect.poll(() => waiting(page)).toEqual([])
    expect((await mockState()).orders).toMatchObject([{ restaurant_id: IDS.restaurant, offline_number: 'C1-001' }])
})

test('la déconnexion prévient des ventes à envoyer et ne les efface pas', async ({ page, context }) => {
    // Le serveur refuse tout envoi : la mise à jour de la base n'a pas encore été faite.
    await context.route(SYNC, (route) => route.fulfill({ status: 404, json: { code: 'PGRST202', message: 'Could not find the function' }, headers: { 'Access-Control-Allow-Origin': '*' } }))
    await openReadyPos(page)
    await goOffline(page, context)
    await fillCart(page)
    await payCash(page)
    await expect(page.getByText(/encaissée hors connexion/)).toBeVisible()
    await goOnline(page, context)
    await expect(page.getByText(/pas encore prêt à recevoir les ventes/).first()).toBeVisible()

    await page.goto('/dashboard')
    await expect(page.getByText(/1 vente hors connexion à envoyer/)).toBeVisible()
    page.once('dialog', (dialog) => { expect(dialog.message()).toContain('pas encore envoyées : 1'); void dialog.dismiss() })
    await page.getByRole('button', { name: 'Déconnexion' }).click()
    await expect(page).toHaveURL(/\/dashboard$/)

    page.once('dialog', (dialog) => dialog.accept())
    await page.getByRole('button', { name: 'Déconnexion' }).click()
    await expect(page).toHaveURL(/\/login$/)
    expect(await waiting(page)).toHaveLength(1)

    // Le tableau de bord suffit à les envoyer.
    await context.unroute(SYNC)
    await login(page)
    await expect(page.getByText('Vente C1-001 envoyée')).toBeVisible()
    expect(await waiting(page)).toEqual([])
})

test('un serveur envoie ses commandes ; l’encaissement d’un collègue attend un caissier', async ({ page, context, mockState }) => {
    await openReadyPos(page)
    await goOffline(page, context)
    await fillCart(page)
    await payCash(page)
    await expect(page.getByText(/encaissée hors connexion/)).toBeVisible()
    await page.goto('about:blank')
    await context.clearCookies()
    await context.setOffline(false)

    await signIn(page, 'serveur@test.local')
    await page.getByRole('button', { name: 'Commandes' }).click()
    await expect(cart(page).getByText(/Un caissier ou le gérant doit se connecter/)).toBeVisible()
    await goOffline(page, context)
    await fillCart(page)
    await button(page, 'Cuisine').click()
    await expect(page.getByText('Commande C1-002 gardée hors connexion')).toBeVisible()
    await goOnline(page, context)
    await expect.poll(async () => (await mockState()).orders).toMatchObject([{ offline_number: 'C1-002', created_by: IDS.waiterProfile }])
    expect(await waiting(page)).toMatchObject([{ label: 'C1-001', received: 10000 }])
})

test('un refus n’empêche pas les ventes suivantes de partir', async ({ page, context, mockState }) => {
    await openReadyPos(page)
    await goOffline(page, context)
    for (const label of ['C1-001', 'C1-002']) {
        await fillCart(page)
        await payCash(page)
        await expect(page.getByText(`Commande ${label} encaissée hors connexion`)).toBeVisible()
    }
    await context.route(SYNC, async (route) => {
        if (route.request().postDataJSON().p_offline_number !== 'C1-001') return route.continue()
        await route.fulfill({ status: 400, json: { code: 'P0001', message: 'INVALID_ORDER' }, headers: { 'Access-Control-Allow-Origin': '*' } })
    })
    await goOnline(page, context)
    await expect(page.getByText('Vente C1-002 envoyée')).toBeVisible()
    expect(await waiting(page)).toMatchObject([{ label: 'C1-001', attempts: 1 }])

    await context.unroute(SYNC)
    await page.getByRole('button', { name: 'Envoyer', exact: true }).click()
    await expect(page.getByText('Vente C1-001 envoyée')).toBeVisible()
    expect((await mockState()).orders).toHaveLength(2)
})

test('une réponse vide ne confirme rien : la vente reste sur la caisse', async ({ page, context, mockState }) => {
    await openReadyPos(page)
    await goOffline(page, context)
    await fillCart(page)
    await payCash(page)
    await expect(page.getByText(/encaissée hors connexion/)).toBeVisible()
    await context.route(SYNC, (route) => route.fulfill({ status: 200, body: '', headers: { 'Access-Control-Allow-Origin': '*' } }))
    await goOnline(page, context)
    await expect.poll(async () => (await waiting(page))[0]).toMatchObject({ label: 'C1-001', lastError: 'Réponse du serveur non reçue.' })
    await expect(page.getByText(/envoyée$/)).toHaveCount(0)

    await context.unroute(SYNC)
    await page.getByRole('button', { name: 'Envoyer', exact: true }).click()
    await expect(page.getByText('Vente C1-001 envoyée')).toBeVisible()
    expect((await mockState()).payments).toHaveLength(1)
})

test('appareil incapable de garder la vente : rien n’est annoncé payé, le panier reste', async ({ page, context }) => {
    await openReadyPos(page)
    await fillCart(page)
    await goOffline(page, context)
    await page.evaluate(() => { IDBObjectStore.prototype.add = () => { throw new DOMException('plein', 'QuotaExceededError') } })
    await payCash(page)
    await expect(page.getByText(/Vente non enregistrée/)).toBeVisible()
    await expect(page.getByText(/encaissée/)).toHaveCount(0)
    await expect(cart(page).getByText('Riz au poulet')).toBeVisible()
    await expect(button(page, 'Encaisser')).toBeEnabled()
    // Tout ou rien : le numéro provisoire n'a pas été consommé non plus.
    expect(await waiting(page)).toEqual([])
    await page.reload()
    await expect(cart(page).getByText('Riz au poulet')).toBeVisible()
    await payCash(page)
    await expect(page.getByText('Commande C1-001 encaissée hors connexion')).toBeVisible()
})

test('Internet revient pendant un encaissement : la page attend la fin pour se recharger', async ({ page, context, mockState }) => {
    await openReadyPos(page)
    await context.setOffline(true)
    await page.reload()
    await fillCart(page)
    await button(page, 'Encaisser').click()
    await context.setOffline(false)
    // Plus long que l'intervalle de rechargement.
    await page.waitForTimeout(8000)
    await page.getByRole('dialog').getByRole('spinbutton').fill('3000')
    await page.getByRole('dialog').getByRole('button', { name: 'Confirmer l’encaissement' }).click()
    await expect(page.getByText('Commande C1-001 encaissée hors connexion')).toBeVisible()
    await expect.poll(async () => (await mockState()).payments, { timeout: 25_000 }).toMatchObject([{ received_amount: 3000 }])
})

/** Contenu d'un ticket ouvert dans sa fenêtre, une fois l'impression lancée par le navigateur. */
async function printedTicket(context: BrowserContext, open: () => Promise<void>) {
    const opening = context.waitForEvent('page')
    await open()
    const ticket = await opening
    await ticket.waitForFunction(() => (window as unknown as { printed?: boolean }).printed)
    const text = (await ticket.locator('.ticket').innerText()).replace(/\s+/g, ' ')
    // Une imprimante thermique ne connaît que le noir : le gris y sort en pointillés.
    await ticket.emulateMedia({ media: 'print' })
    expect(await ticket.locator('.ticket *').evaluateAll((nodes) => [...new Set(nodes.map((node) => getComputedStyle(node).color))])).toEqual(['rgb(0, 0, 0)'])
    await ticket.close()
    return text
}
/** Le navigateur « imprime » sans ouvrir sa fenêtre. */
const spyOnPrint = (context: BrowserContext) =>
    context.addInitScript(() => { window.print = () => { (window as unknown as { printed: boolean }).printed = true } })
/** Aucun QZ Tray sur l'appareil, ou le navigateur interdit de le joindre : la connexion est refusée. */
const refuseQz = (context: BrowserContext) => context.addInitScript(() => {
    window.WebSocket = class { static CLOSED = 3; onerror?: (event: Event) => void; constructor() { setTimeout(() => this.onerror?.(new Event('error'))) } close() {} } as unknown as typeof WebSocket
})
/** QZ Tray simulé : il accepte tout, et garde ce que la caisse voulait imprimer. */
async function simulateQz(context: BrowserContext) {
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
const usePrinter = (request: APIRequestContext) => sql(request, `update restaurants set receipt_printer_name = 'Imprimante de test', kitchen_printer_name = 'Imprimante de test'`)

test('sans QZ Tray ni Internet, le navigateur imprime les tickets client et cuisine', async ({ page, context, request }) => {
    await usePrinter(request)
    await refuseQz(context)
    await spyOnPrint(context)
    await openReadyPos(page)
    await goOffline(page, context)

    await fillCart(page)
    const receipt = await printedTicket(context, () => payWith(page, 'Waafi'))
    expect(receipt).toMatch(/Resto Test.*Ticket client.*CMD C1-001.*À EMPORTER.*1× Riz au poulet 2 300 FDJ.*TOTAL 2 300 FDJ.*Paiement Waafi/i)
    await expect(page.getByText(/Commande C1-001 enregistrée, mais son ticket client n’est pas parti à l’imprimante/)).toBeVisible()
    await expect(page.getByText(/QZ Tray non disponible : vérifiez qu’il est ouvert/).first()).toBeVisible()

    await fillCart(page)
    const kitchen = await printedTicket(context, () => button(page, 'Cuisine').click())
    expect(kitchen).toMatch(/TICKET CUISINE.*C1-002.*A EMPORTER.*1× RIZ AU POULET/)

    // Encaissée ensuite : le ticket client garde les articles et le rendu.
    const change = await printedTicket(context, () => payFirstOrder(page))
    expect(change).toMatch(/CMD C1-002.*Riz au poulet.*Paiement Espèces Reçu 5 000 FDJ Rendu 2 700 FDJ/)

    // Une fenêtre bloquée par le navigateur s'ouvre d'un appui, et tout ticket se réimprime.
    expect(await printedTicket(context, () => page.getByRole('button', { name: 'Ouvrir le ticket' }).last().click())).toContain('Resto Test'.toUpperCase())
    const first = cart(page).getByRole('listitem').filter({ hasText: 'C1-001' })
    expect(await printedTicket(context, () => first.getByRole('button', { name: 'Ticket' }).click())).toContain('CMD C1-001')
})

test('sans Internet, l’imprimante thermique reçoit les tickets, même après un redémarrage de QZ Tray', async ({ page, context, request }) => {
    await usePrinter(request)
    const qz = await simulateQz(context)
    await openReadyPos(page)
    await goOffline(page, context)

    await fillCart(page)
    await payCash(page)
    await expect(page.getByText('Ticket client envoyé à l’imprimante')).toBeVisible()
    expect(qz.printed[0]).toMatch(/RESTO TEST[^]*C1-001[^]*A EMPORTER[^]*1x Riz au poulet +2 300 FDJ[^]*TOTAL +2 300 FDJ[^]*Especes[^]*Rendu +7 700 FDJ/)

    await qz.restart()
    await fillCart(page)
    await button(page, 'Cuisine').click()
    await expect(page.getByText('Ticket cuisine envoyé à l’imprimante')).toBeVisible()
    expect(qz.printed[1]).toMatch(/TICKET CUISINE[^]*C1-002[^]*1x RIZ AU POULET/)
    expect(qz.printed).toHaveLength(2)
    expect(context.pages(), 'aucun ticket de secours').toHaveLength(1)
})

test('ticket d’une vente envoyée entre-temps : il vient du serveur, avec ses deux numéros', async ({ page, context }) => {
    await spyOnPrint(context)
    await openReadyPos(page)
    await goOffline(page, context)
    await fillCart(page)
    const opening = context.waitForEvent('page')
    await payCash(page)
    const ticket = await opening
    await expect(ticket.getByText('CMD C1-001')).toBeVisible()

    await goOnline(page, context)
    await expect.poll(() => waiting(page)).toEqual([])
    await ticket.reload()
    await expect(ticket).toHaveURL(/\/print\/receipt\//)
    await expect(ticket.getByText('CMD #1 (C1-001)')).toBeVisible()
})

test('le navigateur interdit QZ Tray : la caisse le dit, au lieu de se taire', async ({ page, context, browser, request }) => {
    await usePrinter(request)
    await refuseQz(context)
    await spyOnPrint(context)
    await openReadyPos(page)
    // La vraie autorisation du navigateur, et non une réponse simulée : son nom a déjà changé une fois.
    const { targetInfo: { browserContextId } } = await (await context.newCDPSession(page)).send('Target.getTargetInfo')
    await (await browser.newBrowserCDPSession()).send('Browser.setPermission', { permission: { name: 'loopback-network' }, setting: 'denied', origin: new URL(page.url()).origin, browserContextId })
    expect(await page.evaluate(() => navigator.permissions.query({ name: 'loopback-network' as PermissionName }).then(({ state }) => state))).toBe('denied')
    await fillCart(page)
    await payCash(page)
    await expect(page.getByText(/Le navigateur interdit à ce site de joindre QZ Tray.*Applis sur l’appareil/)).toBeVisible()
})

test('l’imprimante reste joignable sans Internet, même après un rechargement', async ({ page, context, request }) => {
    await usePrinter(request)
    await spyOnPrint(context)
    await openReadyPos(page)
    await context.setOffline(true)
    await page.reload()
    let calls = 0
    await context.routeWebSocket(/.*/, (socket) => { calls += 1; return socket.close() })
    const reopened = await context.newPage()
    await page.close()
    await reopened.goto('/pos')
    await fillCart(reopened)
    await payCash(reopened)
    await expect(reopened.getByText(/L’imprimante ne répond pas. Vérifiez le ticket client de la commande C1-001/)).toBeVisible({ timeout: 20_000 })
    expect(calls).toBeGreaterThan(0)
    // Elle ne répond pas : le ticket reste à un appui.
    expect(await printedTicket(context, () => reopened.getByRole('button', { name: 'Ouvrir le ticket' }).click())).toContain('CMD C1-001')
})
