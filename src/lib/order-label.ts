/** Numéro officiel (#45), ou provisoire (C1-007) tant que le serveur n'a pas reçu la commande. */
export function orderLabel({ order_number, offline_number }: { order_number: number | null; offline_number?: string | null }) {
    return order_number === null ? offline_number ?? '—' : `#${order_number}`
}
