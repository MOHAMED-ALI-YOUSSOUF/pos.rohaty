'use client'

import { useEffect, useState } from 'react'
import { PosClient } from '@/app/pos/pos-client'
import { CustomerDisplay } from '@/app/pos/customer-display/customer-display'
import { readRegister } from '@/lib/offline/db'
import { reloadWhenBack } from '@/lib/pwa/reload-when-back'
import type { PosProps } from '@/types'

/**
 * Sans Internet, rouvre la caisse ou l'écran client depuis la copie locale ; affiche
 * `children` pour les autres pages ou si cet appareil n'a jamais ouvert la caisse.
 */
export function OfflineApp({ children }: { children: React.ReactNode }) {
    const [local, setLocal] = useState<{ path: string; register?: PosProps } | null>(null)

    useEffect(() => {
        const path = window.location.pathname
        readRegister().catch(() => undefined).then((register) => setLocal({ path, register }))
    }, [])

    const isRegister = !!local?.register && local.path === '/pos'
    useEffect(() => {
        // Ouverte directement, la page n'a rien à retrouver et se rechargerait sans fin.
        // La caisse, elle, choisit son moment : jamais pendant un encaissement.
        if (!local || local.path === '/offline' || isRegister) return
        return reloadWhenBack()
    }, [local, isRegister])

    if (!local) return <main className="min-h-dvh bg-muted/30" />

    const { path, register } = local
    if (register && isRegister) return <PosClient {...register} offline />
    if (register && path === '/pos/customer-display') {
        const { restaurantId, restaurantName, currency } = register.profile
        return <CustomerDisplay restaurantId={restaurantId} name={restaurantName} logoUrl={null} currency={currency} />
    }
    return children
}
