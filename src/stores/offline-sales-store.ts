import { create } from 'zustand'
import type { OfflineSale } from '@/lib/offline/db'

/** Copie, pour l'affichage, des ventes qui attendent leur envoi dans la base locale. */
interface OfflineSalesStore {
    sales: OfflineSale[]
    /** Vrai si cet appareil garde aussi des ventes d'un autre restaurant : elles attendent son compte. */
    otherRestaurant: boolean
    sending: boolean
}

export const useOfflineSalesStore = create<OfflineSalesStore>(() => ({ sales: [], otherRestaurant: false, sending: false }))
