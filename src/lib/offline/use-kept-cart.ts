import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useOrderStore } from '@/stores/order-store'
import type { Product, RestaurantTable } from '@/types'
import { keepCart } from './cart'

/** Vrai dès que le panier est utilisable. Prévient le vendeur de ce qu'il doit vérifier. */
export function useKeptCart({ profileId, products, tables, onInterrupted }: {
    profileId: string; products: Product[]; tables: RestaurantTable[]; onInterrupted: () => void
}) {
    const [ready, setReady] = useState(false)

    useEffect(() => keepCart(profileId, products, tables, (notice) => {
        setReady(true)
        if (notice === 'restored') {
            toast.info('Panier retrouvé', { action: { label: 'Vider', onClick: () => {
                const { submission, clearOrder } = useOrderStore.getState()
                if (!submission) clearOrder()
            } } })
        } else if (notice === 'changed') {
            toast.warning('Panier mis à jour : des prix ou des produits ont changé. Vérifiez-le avant d’encaisser.', { duration: 15_000 })
        } else if (notice === 'interrupted') {
            onInterrupted()
        } else if (notice === 'other-tab') {
            toast.warning('La caisse est déjà ouverte dans un autre onglet. Le panier de celui-ci ne sera pas conservé.', { duration: 15_000 })
        } else if (notice === 'unavailable') {
            toast.warning('Cet appareil ne peut pas conserver le panier. Ne fermez pas la caisse pendant une commande.', { duration: 15_000 })
        }
    }), [profileId, products, tables, onInterrupted])

    return ready
}
