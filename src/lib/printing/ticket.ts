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
