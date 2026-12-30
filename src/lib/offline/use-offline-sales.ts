import { useEffect } from 'react'
import { toast } from 'sonner'
import { PAYMENT_METHOD } from '@/lib/constants'
import { isPaymentConflict } from '@/lib/sync-issues'
import { refreshOfflineSales, watchOfflineSales } from './sync'
import type { Seller, SentSale } from './sync'

function announce(sent: SentSale[]) {
    toast.success(sent.length > 1 ? `${sent.length} ventes hors connexion envoyées` : `Vente ${sent[0].sale.label} envoyée`)
    for (const { sale, receipt } of sent) {
        const conflict = receipt.issues.find(isPaymentConflict)
        if (conflict) {
            const advice = sale.method === PAYMENT_METHOD.CASH ? 'Gardez les espèces reçues et prévenez le gérant.' : 'Le client a peut-être payé pour rien : prévenez le gérant.'
            toast.warning(`Commande ${sale.label} : elle était déjà ${conflict.code === 'ORDER_CANCELLED' ? 'annulée' : 'payée'} sur une autre caisse. ${advice}`, { duration: 60_000 })
        }
    }
}

/** Suit les ventes faites hors connexion et les envoie dès que la caisse est en ligne. */
export function useOfflineSales({ restaurantId, role }: Seller, online: boolean) {
    useEffect(() => {
        if (online) return watchOfflineSales({ restaurantId, role }, announce)
        void refreshOfflineSales(restaurantId)
    }, [restaurantId, role, online])
}
