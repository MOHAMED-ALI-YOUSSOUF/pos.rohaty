import { PAYMENT_METHOD, PAYMENT_METHOD_LABEL } from './constants'

/** Ce que le serveur signale sur une vente faite hors connexion (fonction sync_sale). */
export interface SyncIssue {
    code: 'PRICE_CHANGED' | 'PRODUCT_UNAVAILABLE' | 'TABLE_NOT_FOUND' | 'DISCOUNT_TOO_HIGH' | 'ORDER_ALREADY_PAID' | 'ORDER_CANCELLED' | 'WRONG_CLOCK'
    detail: string | null
}

/** Un paiement a été reçu pour une commande déjà payée ou annulée ailleurs : il n'est pas compté. */
export const isPaymentConflict = ({ code }: SyncIssue) => code === 'ORDER_ALREADY_PAID' || code === 'ORDER_CANCELLED'

/** Explication pour le gérant. `amount` et `method` : ce que la caisse a reçu. */
export function describeIssue({ code, detail }: SyncIssue, amount: string, method: string | null) {
    const received = `${amount} reçus ${method === PAYMENT_METHOD.CASH ? 'en espèces' : `(${PAYMENT_METHOD_LABEL[method ?? '']})`}`
    return {
        PRICE_CHANGED: `Prix différent du catalogue à l’envoi : ${detail}. Le prix encaissé a été gardé.`,
        PRODUCT_UNAVAILABLE: `Produit indisponible ou supprimé à l’envoi : ${detail}.`,
        TABLE_NOT_FOUND: 'La table a été supprimée entre-temps : la commande est enregistrée sans table.',
        DISCOUNT_TOO_HIGH: `Remise au-delà du plafond du vendeur : ${detail}. La remise a été gardée.`,
        ORDER_ALREADY_PAID: `${received} alors que la commande était déjà payée. Cette somme n’est pas comptée dans les recettes.`,
        ORDER_CANCELLED: `${received} alors que la commande était annulée. Cette somme n’est pas comptée dans les recettes.`,
        WRONG_CLOCK: 'L’heure de la caisse était fausse : la vente est enregistrée à l’heure de son envoi.',
    }[code]
}
