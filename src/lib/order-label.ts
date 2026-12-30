interface Numbers { order_number: number | null; offline_number?: string | null }

/** Numéro officiel (#45), ou provisoire (C1-007) tant que le serveur n'a pas reçu la commande. */
export function orderLabel({ order_number, offline_number }: Numbers) {
    return order_number === null ? offline_number ?? '—' : `#${order_number}`
}

/** Les deux sur un ticket réimprimé, pour le rapprocher du premier : #45 (C1-007). */
export function ticketNumber(order: Numbers) {
    return order.order_number !== null && order.offline_number ? `${orderLabel(order)} (${order.offline_number})` : orderLabel(order)
}
