'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { BrowserOnlyError } from './escpos'
import { openTicket } from './ticket'
import type { TicketRef } from './ticket'

const PRINT_TIMEOUT_MS = 15_000

/** Boutons sous le message, assez grands pour le doigt. */
const BUTTON = 'h-11! flex-1 justify-center m-0! text-sm!'
const classNames = { toast: 'flex-wrap', content: 'basis-[calc(100%-2rem)]!', actionButton: BUTTON, cancelButton: BUTTON }

export type PrintTicket = (ticket: TicketRef, label: string, print: () => Promise<void>) => Promise<void>

/**
 * Envoie les tickets à l'imprimante. La fenêtre du navigateur ne s'ouvre seule que si l'imprimante ne
 * pourra jamais les sortir ; pour une panne, le vendeur choisit : réessayer, ou ouvrir le ticket.
 */
export function usePrintTicket() {
    const [printing, setPrinting] = useState(false)

    async function printTicket(...[ticket, label, print]: Parameters<PrintTicket>) {
        const name = ticket.kind === 'receipt' ? 'client' : 'cuisine'
        // Toujours proposé : le navigateur peut bloquer une fenêtre qui s'ouvre sans appui.
        const open = { label: 'Ouvrir le ticket', onClick: () => openTicket(ticket) }
        setPrinting(true)
        // Une imprimante muette ne doit ni retenir la caisse, ni laisser croire que le ticket est sorti.
        const giveUp = setTimeout(() => {
            setPrinting(false)
            toast.warning(`L’imprimante ne répond pas. Vérifiez le ticket ${name} de la commande ${label}.`, { classNames, duration: 15_000, action: open })
        }, PRINT_TIMEOUT_MS)
        try {
            await print()
            toast.success(`Ticket ${name} envoyé à l’imprimante`)
        } catch (error: unknown) {
            console.error(error)
            const browserOnly = error instanceof BrowserOnlyError
            toast.error(`Commande ${label} enregistrée, mais son ticket ${name} n’est pas parti à l’imprimante.`, {
                classNames, description: error instanceof Error ? error.message : undefined,
                ...(browserOnly
                    ? { duration: 15_000, action: open }
                    // Rien d'autre ne signale ce ticket manquant : laisser le temps de le voir.
                    : { duration: 30_000, cancel: open, action: { label: 'Réessayer', onClick: () => void printTicket(ticket, label, print) } }),
            })
            if (browserOnly) openTicket(ticket)
        } finally {
            clearTimeout(giveUp)
            setPrinting(false)
        }
    }

    return { printing, printTicket }
}
