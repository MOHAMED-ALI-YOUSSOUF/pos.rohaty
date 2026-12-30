import type { CartItem, PosProfile } from '@/types'

/** Remise saisie par le vendeur. Un pourcentage suit le panier. `limit` : son plafond, en % du sous-total. */
export interface Discount { kind: 'percent' | 'amount'; value: number; limit: number }

/** Remise maximale de ce compte, en %. La base applique la même règle (fonction discount_limit). */
export function discountLimit({ role, cashierDiscountLimit }: Pick<PosProfile, 'role' | 'cashierDiscountLimit'>) {
    if (role === 'OWNER') return 100
    // Absent d'une copie locale faite par une version sans remise.
    return role === 'CASHIER' ? cashierDiscountLimit ?? 0 : 0
}

/** Part d'une somme, sans centimes et arrondie vers le bas : jamais plus que le pourcentage annoncé. */
export const share = (amount: number, percent: number) => percent >= 100 ? amount : Math.floor(amount * percent / 100)

/** Montant de la remise, sans centimes. Il reste sous le plafond même si des articles sont retirés ensuite. */
export function discountAmount(discount: Discount | null | undefined, subtotal: number) {
    if (!discount) return 0
    const wanted = discount.kind === 'percent' ? share(subtotal, discount.value) : Math.floor(discount.value)
    return Math.max(0, Math.min(wanted, share(subtotal, discount.limit)))
}

/** Sous-total, remise et total d'un panier : le seul calcul, pour la caisse, l'écran client et les tickets. */
export function cartAmounts({ items, discount }: { items: CartItem[]; discount?: Discount | null }) {
    const subtotal = items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0)
    const amount = discountAmount(discount, subtotal)
    return { subtotal, discount: amount, total: subtotal - amount }
}
