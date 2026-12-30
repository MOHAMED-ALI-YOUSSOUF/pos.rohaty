import { ORDER_TYPE } from '@/lib/constants'
import type { PaymentMethod } from '@/lib/constants'
import { ticketNumber } from '@/lib/order-label'
import type { Payment, PosOrder } from '@/types'
import { BrowserOnlyError } from './escpos'
import type { KitchenTicketData, ReceiptTicketData } from './escpos'

export interface TicketRef {
    kind: 'receipt' | 'kitchen'
    orderId: string
    /** Commande gardée sur cet appareil : le serveur ne l'a pas encore, ou ne répond pas. */
    kept: boolean
}

/** Ouvre le ticket dans une fenêtre, qui l'imprime avec le navigateur : sans QZ Tray, et sans Internet s'il est gardé ici. */
export function openTicket({ kind, orderId, kept }: TicketRef) {
    window.open(kept ? `/offline?ticket=${kind}&order=${orderId}` : `/print/${kind}/${orderId}`, '_blank', 'noopener,width=420,height=720')
}

/** Ticket cuisine d'une commande déjà enregistrée. */
export function kitchenTicketOf(order: PosOrder, restaurantName: string): KitchenTicketData {
    return {
        restaurantName, orderLabel: ticketNumber(order),
        tableLabel: order.order_type === ORDER_TYPE.TAKEAWAY ? 'À emporter' : order.restaurant_tables?.name || 'Table',
        createdAt: order.created_at, note: order.note,
        items: order.order_items.map((item) => ({
            name: item.product_name, quantity: item.quantity, unitPrice: Number(item.unit_price), total: Number(item.total), note: item.note,
        })),
    }
}

/** Ticket client d'une commande payée. Le tiroir-caisse reste fermé, sauf si on le demande. */
export function receiptOf(order: PosOrder, payment: Payment | null, restaurant: { restaurantName: string; currency: string }): ReceiptTicketData {
    if (!payment) throw new BrowserOnlyError('Le paiement de cette commande est introuvable.')
    return {
        ...kitchenTicketOf(order, restaurant.restaurantName), currency: restaurant.currency,
        subtotal: Number(order.subtotal), discount: Number(order.discount), total: Number(order.total),
        paymentMethod: payment.method as PaymentMethod, receivedAmount: Number(payment.received_amount ?? 0), changeAmount: Number(payment.change_amount ?? 0),
    }
}

/** Dernier paiement d'une commande lue sur le serveur. */
export const lastPayment = ({ payments }: PosOrder) =>
    [...(payments ?? [])].sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''))[0] ?? null
