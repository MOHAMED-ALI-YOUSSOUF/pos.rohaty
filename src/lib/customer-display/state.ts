/**
 * Ce que l'écran client a le droit de connaître : rien d'autre ne lui est envoyé
 * (ni identifiants, ni notes, ni table, ni vendeur).
 */
export interface DisplayLine { name: string; quantity: number; unitPrice: number; total: number }
export interface DisplayOrder { lines: DisplayLine[]; subtotal: number; discount: number; tax: number; total: number }
export interface DisplayPayment { total: number; received: number; change: number }

export type DisplayState =
    | { status: 'idle' }
    | { status: 'order'; order: DisplayOrder }
    | { status: 'paid'; payment: DisplayPayment }

/** L'écran client ne sait dire que « hello » ; seule la caisse envoie un état. */
export type DisplayMessage = { type: 'hello' } | { type: 'state'; state: DisplayState }

/** Un canal par restaurant. Changer `v1` si le format des messages change. */
export const displayChannelName = (restaurantId: string) => `rohaty-display:v1:${restaurantId}`

/** Dernière ligne ajoutée ou dont la quantité a changé, -1 s'il n'y en a pas. */
export function findChangedLine(previous: DisplayLine[], next: DisplayLine[]) {
    return next.findLastIndex((line) =>
        !previous.some(({ name, quantity }) => name === line.name && quantity === line.quantity)
    )
}
