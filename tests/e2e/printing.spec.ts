import type { Page } from '@playwright/test'
import { button, cart, chooseTakeaway, expect, openPos, payCash, product, refuseQz, simulateQz, sql, startQz, test, usePrinter } from './fixtures'

/** Avec une imprimante réglée, tout ticket y va directement : aucune fenêtre d'impression du navigateur. */

const DRAWER = '\x1Bp\x00\x19\x78\x1Bp\x01\x19\x78'

async function fillCart(page: Page) {
    await product(page, 'Riz au poulet').click()
    await chooseTakeaway(page)
}

test('une commande payée se réimprime sur l’imprimante, depuis la caisse et l’historique, sans rouvrir le tiroir', async ({ page, context, request }) => {
    await usePrinter(request)
    await sql(request, 'update restaurants set cash_drawer = true')
    const qz = await simulateQz(context)
    await openPos(page)
    await fillCart(page)
    await button(page, 'Remise').click()
    await page.getByRole('dialog').getByRole('button', { name: '10 %' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Appliquer' }).click()
    await payCash(page)
    await expect.poll(() => qz.printed).toHaveLength(1)
    expect(qz.printed[0]).toMatch(/TICKET CLIENT[^]*Remise +-230 FDJ[^]*TOTAL +2 070 FDJ[^]*Recu +10 000 FDJ[^]*Rendu +7 930 FDJ/)
    expect(qz.printed[0]).toContain(DRAWER)
    const receipt = qz.printed[0].replace(DRAWER, '')

    await button(page, 'Ticket').click()
    await expect.poll(() => qz.printed).toHaveLength(2)
    expect(qz.printed[1]).toBe(receipt)

    await page.goto('/dashboard/orders')
    await page.getByRole('row', { name: /#1/ }).getByRole('button', { name: 'Ticket' }).click()
    await expect(page.getByText('Ticket client envoyé à l’imprimante')).toBeVisible()
    expect(qz.printed[2]).toBe(receipt)
    await expect(page).toHaveURL(/\/dashboard\/orders/)
    expect(context.pages(), 'aucune fenêtre ouverte').toHaveLength(1)
})

test('le ticket cuisine se réimprime à l’identique, puis le ticket client suit l’encaissement', async ({ page, context, request }) => {
    await usePrinter(request)
    const qz = await simulateQz(context)
    await openPos(page)
    await fillCart(page)
    await cart(page).getByPlaceholder(/Note/).fill('sans piment')
    await button(page, 'Cuisine').click()
    await expect.poll(() => qz.printed).toHaveLength(1)
    expect(qz.printed[0]).toMatch(/TICKET CUISINE[^]*1x RIZ AU POULET[^]*NOTE COMMANDE: SANS PIMENT/)

    await button(page, 'Imprimer le ticket cuisine').click()
    await expect.poll(() => qz.printed).toHaveLength(2)
    expect(qz.printed[1]).toBe(qz.printed[0])

    await button(page, 'Encaisser').click()
    await button(page, 'Waafi').click()
    await button(page, 'Encaisser').click()
    await expect.poll(() => qz.printed).toHaveLength(3)
    expect(qz.printed[2]).toMatch(/TICKET CLIENT[^]*#1 [^]*TOTAL +2 300 FDJ[^]*Paiement +Waafi/)
    await button(page, 'Ticket').click()
    await expect.poll(() => qz.printed).toHaveLength(4)
    expect(qz.printed[3]).toBe(qz.printed[2])
    expect(context.pages(), 'aucune fenêtre ouverte').toHaveLength(1)
})

test('QZ Tray fermé : aucune fenêtre ne s’ouvre, et « Réessayer » imprime une fois QZ Tray ouvert', async ({ page, context, request }) => {
    await usePrinter(request)
    const qz = await simulateQz(context)
    await refuseQz(context)
    await openPos(page)
    await fillCart(page)
    await payCash(page)
    const failure = page.getByRole('listitem').filter({ hasText: 'Commande #1 enregistrée, mais son ticket client n’est pas parti à l’imprimante' })
    await expect(failure).toContainText('QZ Tray non disponible')
    for (const name of ['Ouvrir le ticket', 'Réessayer']) {
        const box = await failure.getByRole('button', { name }).boundingBox()
        expect(box!.height, `« ${name} » se touche sans viser`).toBeGreaterThanOrEqual(44)
    }

    await startQz(page)
    await failure.getByRole('button', { name: 'Réessayer' }).click()
    await expect(page.getByText('Ticket client envoyé à l’imprimante')).toBeVisible()
    expect(qz.printed).toEqual([expect.stringMatching(/TICKET CLIENT[^]*TOTAL +2 300 FDJ/)])
    expect(context.pages(), 'aucune fenêtre ouverte').toHaveLength(1)
})
