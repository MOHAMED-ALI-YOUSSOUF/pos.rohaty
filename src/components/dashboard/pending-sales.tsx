'use client'

import { useEffect } from 'react'
import { OfflineBanner } from '@/components/pos/connection-status'
import type { Seller } from '@/lib/offline/sync'
import { useOfflineSales } from '@/lib/offline/use-offline-sales'
import { useConnectionStore, watchConnection } from '@/stores/connection-store'

/** Envoie aussi depuis le tableau de bord les ventes que cet appareil a gardées. */
export function PendingSales({ restaurantId, role }: Seller) {
    const online = useConnectionStore((state) => state.online)
    useEffect(watchConnection, [])
    useOfflineSales({ restaurantId, role }, online)
    return online && <OfflineBanner online />
}
