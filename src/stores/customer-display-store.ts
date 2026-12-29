import { create } from 'zustand'
import type { DisplayOrder, DisplayPayment } from '@/lib/customer-display/state'

const PAYMENT_VISIBLE_MS = 8000

/** Ce que l'écran client montre à la place du panier en cours. */
type CustomerDisplayStore = {
    /** Commande en attente ouverte pour encaissement. */
    order: DisplayOrder | null
    /** Dernier paiement enregistré, affiché quelques secondes. */
    payment: DisplayPayment | null
    showOrder: (order: DisplayOrder) => void
    hideOrder: () => void
    showPayment: (payment: DisplayPayment) => void
    hidePayment: () => void
}

export const useCustomerDisplayStore = create<CustomerDisplayStore>((set) => ({
    order: null,
    payment: null,

    showOrder: (order) => set({ order, payment: null }),
    hideOrder: () => set({ order: null }),

    showPayment: (payment) => {
        set({ payment })
        setTimeout(() => set((state) => (state.payment === payment ? { payment: null } : state)), PAYMENT_VISIBLE_MS)
    },
    hidePayment: () => set({ payment: null }),
}))
