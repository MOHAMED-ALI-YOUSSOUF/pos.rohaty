'use client'

import { useEffect, useState } from 'react'
import { KitchenTicket } from '@/app/print/kitchen/[orderId]/kitchen-ticket'
import { ReceiptTicket } from '@/app/print/receipt/[orderId]/receipt-ticket'
import { readTicket } from '@/lib/offline/db'
import type { PosProfile } from '@/types'

/** Ticket d'une commande gardée sur cet appareil, le même que celui du serveur. Il s'imprime sans Internet. */
export function LocalTicket({ kind, orderId, profile }: { kind: string; orderId: string; profile: PosProfile }) {
    const { restaurantId, restaurantName, currency } = profile
    const [order, setOrder] = useState<Awaited<ReturnType<typeof readTicket>>>(null)

    useEffect(() => {
        readTicket(restaurantId, orderId).catch(() => null).then((kept) => {
            if (kept) setOrder(kept)
            // Envoyée entre-temps : c'est maintenant le serveur qui l'a.
            else window.location.replace(`/print/${kind === 'kitchen' ? 'kitchen' : 'receipt'}/${encodeURIComponent(orderId)}`)
        })
    }, [kind, orderId, restaurantId])

    if (!order) return <main className="min-h-dvh bg-neutral-100" />
    const ticket = { ...order, restaurants: { name: restaurantName, currency } }
    return kind === 'kitchen' ? <KitchenTicket order={ticket} /> : <ReceiptTicket order={ticket} />
}
