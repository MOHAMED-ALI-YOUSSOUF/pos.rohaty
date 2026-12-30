'use client'

import qz from 'qz-tray'
import { BrowserOnlyError, buildDrawerOpening, buildKitchenTicket, buildReceipt, buildTest } from './escpos'
import type { KitchenTicketData, ReceiptTicketData } from './escpos'

/** Connexion en cours, le temps qu'elle aboutisse. Terminée, elle est oubliée : QZ Tray peut redémarrer dans la journée. */
let connectionPromise: Promise<void> | null = null

/** Chrome et Edge demandent, pour chaque adresse, le droit de joindre un programme de l'appareil. Refusé, rien ne le montre. */
async function isBlockedByBrowser() {
    // Depuis Chrome 145, l'ancien nom ne dit plus si l'accès est refusé ; avant, le nouveau est inconnu.
    for (const name of ['loopback-network', 'local-network-access']) {
        try { return (await navigator.permissions.query({ name: name as PermissionName })).state === 'denied' } catch { /* nom inconnu de ce navigateur */ }
    }
    return false
}

export async function connectQz() {
    if (!connectionPromise && qz.websocket.isActive()) return
    // Un seul passage : le vendeur doit savoir tout de suite que le ticket n'est pas sorti.
    connectionPromise ??= qz.websocket.connect({ retries: 0 }).catch(async (error: unknown) => {
        if (await isBlockedByBrowser()) throw new Error('Le navigateur interdit à ce site de joindre QZ Tray. Cliquez sur l’icône à gauche de l’adresse, autorisez « Applis sur l’appareil », puis réessayez.')
        const reason = error instanceof Error ? error.message : ''
        throw new Error(`QZ Tray non disponible : ${!reason || reason.startsWith('Unable to establish') ? 'vérifiez qu’il est ouvert sur cet appareil et, si le navigateur le demande, autorisez l’accès aux applis de cet appareil.' : reason}`)
    }).finally(() => { connectionPromise = null })
    return connectionPromise
}

export async function getPrinters() {
    await connectQz()
    const printers = await qz.printers.find()
    return Array.isArray(printers) ? printers : [printers]
}

export async function printKitchenTicket(printerName: string | null | undefined, ticket: KitchenTicketData) {
    if (!printerName) throw new BrowserOnlyError('Imprimante cuisine non configurée')
    return printRaw(printerName, buildKitchenTicket(ticket))
}

export async function printReceipt(printerName: string | null | undefined, ticket: ReceiptTicketData) {
    if (!printerName) throw new BrowserOnlyError('Imprimante reçu non configurée')
    let receipt: string
    try {
        receipt = buildReceipt(ticket)
    } catch (error) {
        // Le ticket passera par le navigateur, qui ne sait pas ouvrir le tiroir.
        if (ticket.openDrawer) openCashDrawer(printerName).catch((reason) => console.error('Tiroir-caisse non ouvert', reason))
        throw error
    }
    return printRaw(printerName, receipt)
}

/** Ouvre le tiroir-caisse branché sur cette imprimante. */
export async function openCashDrawer(printerName: string) {
    return printRaw(printerName, buildDrawerOpening())
}

export async function printTest(printerName: string) {
    return printRaw(printerName, buildTest())
}

async function printRaw(printerName: string, job: string) {
    await connectQz()
    const printer = await qz.printers.find(printerName)
    if (Array.isArray(printer) ? !printer.includes(printerName) : printer !== printerName) throw new Error(`Imprimante introuvable : ${printerName}`)
    await qz.print(qz.configs.create(printerName, { encoding: 'UTF-8' }), [job])
}
