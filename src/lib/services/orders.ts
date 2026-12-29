import type { SupabaseClient } from '@supabase/supabase-js'
import type { CartItem, Submission } from '@/types'
import type { OrderType } from '@/lib/constants'
import { callSale } from './sale-rpc'

export interface CreateOrderInput extends Submission {
    tableId: string | null
    orderType: OrderType
    note: string
    items: CartItem[]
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
        p_terminal_id: input.terminalId,
    })
}

export function cancelOrder(supabase: SupabaseClient, orderId: string) {
    return callSale(supabase, 'cancel_order', { p_order_id: orderId })
}
