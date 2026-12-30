import { syncSale } from '@/lib/services/orders'
import { isAccountRefusal, isUncertain, saleErrorMessage } from '@/lib/services/sale-rpc'
import { createClient } from '@/lib/supabase/client'
import { useOfflineSalesStore } from '@/stores/offline-sales-store'
import type { PosProfile } from '@/types'
import { readSales, removeSale, saveFailedAttempt } from './db'
import type { OfflineSale } from './db'

export type Seller = Pick<PosProfile, 'restaurantId' | 'role'>
export interface SentSale { sale: OfflineSale; receipt: Awaited<ReturnType<typeof syncSale>> }

const RETRY_MS = 5_000
const MAX_RETRY_MS = 5 * 60_000

/** 5 s, 10 s, 20 s… jusqu'à 5 minutes, un peu décalés pour que les caisses n'insistent pas toutes ensemble. */
export const retryDelay = (failures: number) => Math.min(RETRY_MS * 2 ** (failures - 1), MAX_RETRY_MS) * (0.8 + Math.random() * 0.4)

/** Relit la base locale, seule à faire foi. Sans stockage, il n'y a rien à envoyer. */
export async function refreshOfflineSales(restaurantId: string) {
    const all = await readSales().catch(() => [])
    const sales = all.filter((sale) => sale.restaurantId === restaurantId)
    useOfflineSalesStore.setState({ sales, otherRestaurant: sales.length < all.length })
}

/** Un essai pour chaque vente de ce restaurant, dans l'ordre. Rend celles que le serveur a confirmées. */
export async function sendOfflineSales({ restaurantId, role }: Seller) {
    const sent: SentSale[] = []
    const send = async () => {
        const held = new Set<string>()
        for (const sale of await readSales()) {
            if (sale.restaurantId !== restaurantId) continue
            // La suite d'une commande attend que son début soit passé ; un serveur n'envoie pas d'encaissement.
            if (held.has(sale.orderId) || (role === 'WAITER' && sale.received !== null)) {
                held.add(sale.orderId)
                continue
            }
            try {
                const receipt = await syncSale(createClient(), sale)
                await removeSale(sale.sequence)
                sent.push({ sale, receipt })
            } catch (error) {
                const uncertain = isUncertain(error)
                await saveFailedAttempt(sale, uncertain ? 'Réponse du serveur non reçue.' : saleErrorMessage(error))
                // Connexion ou compte en cause : les suivantes échoueraient aussi. Sinon, cette vente ne bloque pas les autres.
                if (uncertain || isAccountRefusal(error)) return
                held.add(sale.orderId)
            }
        }
    }

    useOfflineSalesStore.setState({ sending: true })
    try {
        // Un seul onglet envoie à la fois. Sans verrou, le serveur écarte de toute façon les doublons.
        if (navigator.locks) await navigator.locks.request('rohaty-offline-sales', { ifAvailable: true }, async (lock) => { if (lock) await send() })
        else await send()
    } catch (error) {
        console.error('Envoi des ventes interrompu', error)
    }
    await refreshOfflineSales(restaurantId)
    useOfflineSalesStore.setState({ sending: false })
    return sent
}

let sendAgain = () => {}
/** Envoie tout de suite, sans attendre le prochain essai. Sans effet hors connexion. */
export const sendNow = () => sendAgain()

/** À appeler après chaque vente gardée sur l'appareil. */
export async function offlineSaleAdded(restaurantId: string) {
    await refreshOfflineSales(restaurantId)
    sendNow()
}

/** Envoie les ventes en attente et réessaie jusqu'à la dernière. Renvoie la fonction d'arrêt. */
export function watchOfflineSales(seller: Seller, onSent: (sent: SentSale[]) => void) {
    let timer: ReturnType<typeof setTimeout>
    let stopped = false
    let failures = 0

    const run = async () => {
        clearTimeout(timer)
        const sent = await sendOfflineSales(seller)
        if (stopped) return
        if (sent.length > 0) onSent(sent)
        failures = useOfflineSalesStore.getState().sales.length === 0 ? 0 : failures + 1
        clearTimeout(timer)
        if (failures > 0) timer = setTimeout(run, retryDelay(failures))
    }
    const runNow = () => { failures = 0; void run() }
    // Un autre onglet a pu garder ou envoyer des ventes entre-temps.
    const onVisible = () => { if (document.visibilityState === 'visible') runNow() }

    sendAgain = runNow
    document.addEventListener('visibilitychange', onVisible)
    void run()

    return () => {
        stopped = true
        clearTimeout(timer)
        document.removeEventListener('visibilitychange', onVisible)
        if (sendAgain === runNow) sendAgain = () => {}
    }
}
