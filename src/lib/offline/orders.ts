import { ORDER_STATUS } from '@/lib/constants'
import { createClient } from '@/lib/supabase/client'
import type { PosOrder } from '@/types'
import { saveOpenOrders } from './db'

export const isOpen = ({ status }: PosOrder) => status === ORDER_STATUS.OPEN || status === ORDER_STATUS.SENT_TO_KITCHEN

/** De quoi afficher une commande, l'encaisser et imprimer ses tickets. */
const COLUMNS = '*, restaurant_tables(name), order_items(product_name, quantity, unit_price, total, note), payments(method, amount, received_amount, change_amount, created_at)'

export async function fetchOrder(orderId: string) {
    const { data, error } = await createClient().from('orders').select(COLUMNS).eq('id', orderId).single()
    if (error) throw error
    return data as PosOrder
}

/** Commandes récentes, lues sur le serveur. Garde au passage celles que cette caisse pourra encaisser sans lui. */
export async function fetchOrders(restaurantId: string, terminalId: string | null) {
    const { data, error } = await createClient()
        .from('orders')
        .select(COLUMNS)
        .eq('restaurant_id', restaurantId)
        .in('status', [ORDER_STATUS.OPEN, ORDER_STATUS.SENT_TO_KITCHEN, ORDER_STATUS.PAID])
        .order('created_at', { ascending: false })
        .limit(40)
    if (error) throw error

    const orders = data as PosOrder[]
    if (terminalId) {
        await saveOpenOrders(restaurantId, orders.filter((order) => isOpen(order) && order.terminal_id === terminalId))
            .catch((error) => console.error('Commandes non conservées', error))
    }
    return orders
}
