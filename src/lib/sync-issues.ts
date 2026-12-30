/** Ce que le serveur signale sur une vente faite hors connexion (fonction sync_sale). */
export interface SyncIssue {
    code: 'PRICE_CHANGED' | 'PRODUCT_UNAVAILABLE' | 'TABLE_NOT_FOUND' | 'ORDER_ALREADY_PAID' | 'ORDER_CANCELLED' | 'WRONG_CLOCK'
    detail: string | null
}

/** Des espèces ont été reçues pour une commande déjà payée ou annulée ailleurs : elles ne sont pas comptées. */
export const isCashConflict = ({ code }: SyncIssue) => code === 'ORDER_ALREADY_PAID' || code === 'ORDER_CANCELLED'

/** Explication pour le gérant. `cash` : montant en espèces concerné. */
export function describeIssue({ code, detail }: SyncIssue, cash: string) {
    return {
        PRICE_CHANGED: `Prix différent du catalogue à l’envoi : ${detail}. Le prix encaissé a été gardé.`,
        PRODUCT_UNAVAILABLE: `Produit indisponible ou supprimé à l’envoi : ${detail}.`,
        TABLE_NOT_FOUND: 'La table a été supprimée entre-temps : la commande est enregistrée sans table.',
        ORDER_ALREADY_PAID: `${cash} reçus en espèces alors que la commande était déjà payée. Cette somme n’est pas comptée dans les recettes.`,
        ORDER_CANCELLED: `${cash} reçus en espèces alors que la commande était annulée. Cette somme n’est pas comptée dans les recettes.`,
        WRONG_CLOCK: 'L’heure de la caisse était fausse : la vente est enregistrée à l’heure de son envoi.',
    }[code]
}
