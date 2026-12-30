import type { SupabaseClient } from '@supabase/supabase-js'
import type { CartItem, Submission } from '@/types'
import type { OrderType } from '@/lib/constants'
import type { OfflineSale } from '@/lib/offline/db'
import type { SyncIssue } from '@/lib/sync-issues'
import { callSale } from './sale-rpc'
import type { SaleReceipt } from './sale-rpc'

export interface CreateOrderInput extends Submission {
    tableId: string | null
    orderType: OrderType
    note: string
    items: CartItem[]
    /** Montant, déjà calculé. */
    discount: number
    terminalId: string | null
}

/** Enregistre la commande et, si un mode de paiement est donné, son encaissement : tout ou rien. */
export function createOrder(supabase: SupabaseClient, input: CreateOrderInput) {
    return callSale(supabase, 'create_order', {
        p_order_id: input.orderId,
        p_order_type: input.orderType,
        p_items: input.items.map((item) => ({
            product_id: item.productId,
            quantity: item.quantity,
            unit_price: item.unitPrice,
            note: item.note || null,
        })),
        p_table_id: input.tableId,
        p_note: input.note || null,
        p_method: input.method,
        p_received: input.received,
        p_discount: input.discount,
        p_terminal_id: input.terminalId,
    })
}

/**
 * Envoie une vente faite hors connexion. Le serveur l'enregistre une seule fois, à l'heure où elle
 * a eu lieu, et signale ce qui a changé depuis (`issues`).
 */
export function syncSale(supabase: SupabaseClient, { id, orderId, restaurantId, sellerId, terminalId, label, soldAt, order, method, received, discount }: OfflineSale) {
    return callSale<SaleReceipt & { issues: SyncIssue[] }>(supabase, 'sync_sale', {
        p_operation_id: id,
        p_restaurant_id: restaurantId,
        p_seller_id: sellerId,
        p_order_id: orderId,
        p_age_seconds: (Date.now() - soldAt) / 1000,
        p_order: order && {
            order_type: order.orderType,
            table_id: order.tableId,
            note: order.note || null,
            items: order.items.map(({ productId, productName, quantity, unitPrice, note }) => ({
                product_id: productId, name: productName, quantity, unit_price: unitPrice, note: note || null,
            })),
        },
        p_method: method,
        p_received: received,
        p_discount: discount ?? null,
        p_offline_number: order && label,
        p_terminal_id: terminalId,
    })
}

export function cancelOrder(supabase: SupabaseClient, orderId: string) {
    return callSale(supabase, 'cancel_order', { p_order_id: orderId })
}
