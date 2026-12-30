'use client'

import { useEffect, useState } from 'react'
import { PosClient } from '@/app/pos/pos-client'
import { CustomerDisplay } from '@/app/pos/customer-display/customer-display'
import { readRegister } from '@/lib/offline/db'
import { supabaseAnswers } from '@/stores/connection-store'
import type { PosProps } from '@/types'

const CHECK_MS = 5000

async function siteAnswers() {
    try {
        return (await fetch('/manifest.webmanifest', { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(CHECK_MS) })).ok
    } catch {
        return false
    }
}

/**
 * Sans Internet, rouvre la caisse ou l'écran client depuis la copie locale ; affiche
 * `children` pour les autres pages ou si cet appareil n'a jamais ouvert la caisse.
 */
export function OfflineApp({ children }: { children: React.ReactNode }) {
    const [local, setLocal] = useState<{ path: string; register?: PosProps } | null>(null)

    useEffect(() => {
        const path = window.location.pathname
        readRegister().catch(() => undefined).then((register) => setLocal({ path, register }))

        // Ouverte directement, la page n'a rien à retrouver et se rechargerait sans fin.
        if (path === '/offline') return
        // Le site et Supabase doivent répondre : sans Supabase, /pos renverrait à la connexion.
        // Aucune vente n'est possible ici et le panier est conservé : recharger ne coupe rien.
        const timer = setInterval(async () => {
            if (await siteAnswers() && await supabaseAnswers()) window.location.reload()
        }, CHECK_MS)
        return () => clearInterval(timer)
    }, [])

    if (!local) return <main className="min-h-dvh bg-muted/30" />

    const { path, register } = local
    if (register && path === '/pos') return <PosClient {...register} offline />
    if (register && path === '/pos/customer-display') {
        const { restaurantId, restaurantName, currency } = register.profile
        return <CustomerDisplay restaurantId={restaurantId} name={restaurantName} logoUrl={null} currency={currency} />
    }
    return children
}
