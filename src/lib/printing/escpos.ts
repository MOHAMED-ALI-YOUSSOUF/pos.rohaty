import { PAYMENT_METHOD_LABEL } from '@/lib/constants'
import { formatPrice } from '@/lib/formatters'
import type { PaymentMethod } from '@/lib/constants'

/** Tickets en ESC/POS, le langage commun des imprimantes thermiques. */

export interface ThermalItem { name: string; quantity: number; unitPrice?: number; total?: number; note?: string | null }
export interface KitchenTicketData { restaurantName: string; orderLabel: string; tableLabel: string; createdAt?: string; note?: string | null; items: ThermalItem[] }
export interface ReceiptTicketData extends KitchenTicketData { currency: string; subtotal: number; discount: number; total: number; paymentMethod: PaymentMethod; receivedAmount: number; changeAmount: number; openDrawer?: boolean }

/** Ticket que l'imprimante ne pourra jamais sortir : seul le navigateur le peut. */
export class BrowserOnlyError extends Error {}

/** Un rouleau de 80 mm reçoit 42 ou 48 caractères par ligne selon l'imprimante : 42 tient sur toutes. */
const WIDTH = 42
const DIVIDER = '-'.repeat(WIDTH)

/** Gras et deux fois plus haut. « Grand » double aussi la largeur : deux fois moins de caractères par ligne. */
const TALL = '\x1B!\x18'
const BIG = '\x1B!\x38'
const BIG_WIDTH = WIDTH / 2
const style = (code: string, rows: string[]) => rows.map((row) => `${code}${row}\x1B!\x00`)

/** Signes à remplacer. Les accents, les fractions et les espaces spéciaux se décomposent tout seuls. */
const SUBSTITUTES: Record<string, string> = {
    œ: 'oe', Œ: 'OE', æ: 'ae', Æ: 'AE', ß: 'ss', ı: 'i', ø: 'o', Ø: 'O',
    '⁄': '/', '×': 'x', '°': 'o', '€': 'EUR', '‘': "'", '’': "'", '“': '"', '”': '"', '«': '"', '»': '"', '–': '-', '—': '-',
}

/** Seules les lettres de base sortent bien sur toutes les imprimantes : « bœuf grillé » devient « boeuf grille ». */
const printable = (value: string) =>
    value.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\x20-\x7E]/gu, (sign) => SUBSTITUTES[sign] ?? ' ').replace(/ +/g, ' ').trim()

/** Refuse le texte qui disparaîtrait en entier, en arabe par exemple : le ticket du navigateur, lui, sait l'écrire. */
function readable(value: string) {
    if (/[\p{L}\p{N}]/u.test(value) && !/\w/.test(printable(value))) throw new BrowserOnlyError(`« ${value} » ne peut pas s’écrire sur une imprimante thermique. Imprimez le ticket du navigateur.`)
    return value
}

/** Passe à la ligne entre les mots, sans rien couper. */
const wrap = (value: string, width = WIDTH) =>
    Array.from(printable(value).matchAll(new RegExp(`(.{1,${width}})(?: |$)|(.{${width}})`, 'g')), ([, words, letters]) => words ?? letters)
const center = (value: string, width = WIDTH) => wrap(value, width).map((row) => ' '.repeat((width - row.length) / 2) + row)
const indent = (rows: string[]) => rows.map((row) => `   ${row}`)
/** Décale la suite d'un nom long : en cuisine, elle ne doit pas passer pour un autre plat. */
const hang = ([first = '', ...rest]: string[]) => [first, ...indent(rest)]

/** Libellé à gauche, sur plusieurs lignes au besoin, et valeur à droite de la première. */
function columns(left: string, right: string, width = WIDTH) {
    const value = printable(right)
    const [first, ...rest] = hang(wrap(left, width - value.length - 1))
    return [first.padEnd(width - value.length) + value, ...rest]
}

function header(ticket: KitchenTicketData, title: string) {
    const date = new Date(ticket.createdAt || Date.now())
    const time = date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
    return [
        ...style(TALL, center(ticket.restaurantName.toUpperCase())), ...center(title), DIVIDER,
        ...style(BIG, [...columns(ticket.orderLabel, time, BIG_WIDTH), ...wrap(readable(ticket.tableLabel).toUpperCase(), BIG_WIDTH)]),
        date.toLocaleDateString('fr-FR'), DIVIDER,
    ]
}

const noteOf = ({ note }: ThermalItem) => note ? indent(wrap(`NOTE: ${readable(note)}`, WIDTH - 3)) : []

const RESET = '\x1B@'
/**
 * Ouvre le tiroir-caisse branché sur l'imprimante : une impulsion de 50 ms, puis 240 ms de repos (ESC p, en unités de 2 ms).
 * Selon sa marque, le tiroir répond sur l'une ou l'autre des deux sorties : l'autre impulsion est sans effet.
 */
const OPEN_DRAWER = ['\x00', '\x01'].map((output) => `\x1Bp${output}\x19\x78`).join('')
/** Remet l'imprimante à zéro, imprime, puis avance le papier jusqu'à la lame avant de couper : le bas du ticket reste entier. */
const job = (rows: string[], before = '') => `${RESET}${before}${rows.join('\n')}\n\n\n\x1DVB\x00`

/** Ouvre le tiroir sans rien imprimer. */
export const buildDrawerOpening = () => RESET + OPEN_DRAWER

export function buildKitchenTicket(ticket: KitchenTicketData) {
    return job([
        ...header(ticket, 'TICKET CUISINE'),
        ...ticket.items.flatMap((item) => [...style(TALL, hang(wrap(`${item.quantity}x ${readable(item.name).toUpperCase()}`, WIDTH - 3))), ...noteOf(item)]),
        ...(ticket.note ? [DIVIDER, ...style(TALL, wrap(`NOTE COMMANDE: ${readable(ticket.note).toUpperCase()}`))] : []),
        DIVIDER, ...center('FIN DU TICKET'),
    ])
}

export function buildReceipt(ticket: ReceiptTicketData) {
    const price = (value: number) => formatPrice(value, ticket.currency)
    return job([
        ...header(ticket, 'TICKET CLIENT'),
        ...ticket.items.flatMap((item) => [...columns(`${item.quantity}x ${readable(item.name)}`, price(item.total ?? item.quantity * Number(item.unitPrice || 0))), ...noteOf(item)]),
        DIVIDER,
        ...(ticket.discount > 0 ? [...columns('Sous-total', price(ticket.subtotal)), ...columns('Remise', `-${price(ticket.discount)}`)] : []),
        ...style(TALL, columns('TOTAL', price(ticket.total))), DIVIDER,
        ...columns('Paiement', PAYMENT_METHOD_LABEL[ticket.paymentMethod] || ticket.paymentMethod),
        ...(ticket.paymentMethod === 'CASH' ? [...columns('Reçu', price(ticket.receivedAmount)), ...columns('Rendu', price(ticket.changeAmount))] : []),
        DIVIDER, ...center('Merci et à bientôt !'),
    ], ticket.openDrawer ? OPEN_DRAWER : '')
}

export function buildTest() {
    return job([
        ...style(BIG, center('QRMENU-POS', BIG_WIDTH)), ...center('Test impression'), DIVIDER,
        ...wrap('Chaque trait doit tenir sur une seule ligne. Sinon, il faut un papier de 80 mm.'), DIVIDER,
        ...center('Imprimante OK'),
    ])
}
