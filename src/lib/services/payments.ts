import type { SupabaseClient } from '@supabase/supabase-js'
import type { PaymentMethod } from '@/lib/constants'
import { callSale } from './sale-rpc'

export interface PayOrderInput {
    /** Créé par la caisse, gardé pour chaque nouvel essai du même encaissement. */
    paymentId: string
    orderId: string
    method: PaymentMethod
    received: number | null
    /** Remise de la commande, changée ou non. */
    discount: number
    terminalId: string | null
}

/** Encaisse une commande en attente. */
export function payOrder(supabase: SupabaseClient, input: PayOrderInput) {
    return callSale(supabase, 'pay_order', {
        p_payment_id: input.paymentId,
        p_order_id: input.orderId,
        p_method: input.method,
        p_received: input.received,
        p_discount: input.discount,
        p_terminal_id: input.terminalId,
    })
}
