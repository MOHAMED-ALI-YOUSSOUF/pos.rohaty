import { openDB } from 'idb'
import type { DBSchema, IDBPDatabase } from 'idb'
import type { OrderType, PaymentMethod } from '@/lib/constants'
import { cartAmounts } from '@/lib/discount'
import type { Discount } from '@/lib/discount'
import { orderLabel } from '@/lib/order-label'
import type { CartItem, PosOrder, PosProps, Submission } from '@/types'

export interface SavedCart {
    orderType: OrderType
    tableId: string | null
    tableName: string | null
    items: CartItem[]
    note: string
    /** Absente d'un panier gardé par une version sans remise. */
    discount?: Discount | null
    /** Présente si la vente est partie au serveur sans réponse connue : elle a peut-être été enregistrée. */
    submission: Submission | null
}

export interface Terminal {
    id: string
    /** Donné par le serveur à la première connexion. */
    number: number | null
    /** Dernier numéro provisoire donné ici (C1-007 : 7). Ne repart jamais de zéro. */
    lastOffline?: number
}

/**
 * Opération faite sans serveur. Elle ne change plus ensuite, hors suivi des envois, et ne quitte
 * cet appareil qu'une fois son enregistrement confirmé par le serveur.
 */
export interface OfflineSale {
    /** Ordre d'arrivée, donné par la base locale. */
    sequence: number
    /** Le même à chaque envoi : le serveur ne compte l'opération qu'une fois. */
    id: string
    orderId: string
    restaurantId: string
    sellerId: string
    terminalId: string
    /** Numéro sur le ticket : provisoire (C1-007), ou officiel (#45) si la commande l'avait déjà. */
    label: string
    tableLabel: string
    total: number
    /** Heure de cet appareil. */
    soldAt: number
    /** `null` : l'opération encaisse une commande déjà créée. */
    order: Pick<SavedCart, 'orderType' | 'tableId' | 'note' | 'items'> | null
    /** Constaté par le vendeur, comme en ligne ; `null` : commande à payer. */
    method: PaymentMethod | null
    /** Montant reçu : le total, ou plus en espèces ; `null` : commande à payer. */
    received: number | null
    /** Montant de la remise. Absent d'une vente gardée par une version sans remise. */
    discount?: number
    /** La commande telle que vendue : de quoi imprimer son ticket sans serveur. */
    ticket: PosOrder
    attempts: number
    lastError: string | null
}

export interface OfflinePayment { method: PaymentMethod; received: number }

/** Vente refusée avant d'être enregistrée ; le message est pour le vendeur. */
export class OfflineSaleError extends Error {}

/**
 * Base locale de la caisse, dans ce navigateur : de quoi rouvrir la caisse et vendre sans
 * Internet, puis envoyer les ventes au serveur, seul à garder l'historique.
 */
interface PosDatabase extends DBSchema {
    /** Une seule fiche : la dernière caisse ouverte ici. Un autre restaurant la remplace. */
    register: { key: string; value: PosProps }
    /** Un panier par vendeur (clé : profil), jamais montré à un autre. */
    carts: { key: string; value: SavedCart }
    /** Identité de cette caisse dans chaque restaurant ; elle survit à la déconnexion. */
    terminals: { key: string; value: Terminal }
    /** Ventes à envoyer, dans l'ordre. Elles survivent à la déconnexion. */
    sales: { key: number; value: OfflineSale; indexes: { id: string } }
    /** Commandes de cette caisse à encaisser : les seules payables hors connexion. */
    openOrders: { key: string; value: PosOrder }
}

const OPEN_TIMEOUT_MS = 3000
const CURRENT = 'current'

let database: Promise<IDBPDatabase<PosDatabase>> | null = null

function openDatabase() {
    if (database) return database
    const forget = () => { database = null }

    const opening = openDB<PosDatabase>('rohaty-pos', 3, {
        upgrade(db, oldVersion) {
            if (oldVersion < 1) {
                db.createObjectStore('register')
                db.createObjectStore('carts')
            }
            if (oldVersion < 2) db.createObjectStore('terminals')
            if (oldVersion < 3) {
                db.createObjectStore('sales', { keyPath: 'sequence', autoIncrement: true }).createIndex('id', 'id', { unique: true })
                db.createObjectStore('openOrders', { keyPath: 'id' })
            }
        },
        // Laisse un onglet plus récent faire évoluer la base au lieu de le bloquer.
        blocking(_current, _blocked, event) {
            (event.target as IDBDatabase).close()
            forget()
        },
        terminated: forget,
    })
    // Un stockage bloqué ne doit jamais empêcher la caisse de s'ouvrir.
    const timeout = new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error('Le stockage local ne répond pas')), OPEN_TIMEOUT_MS)
    })

    database = Promise.race([opening, timeout])
    database.catch(forget)
    return database
}

export async function saveRegister({ categories, products, tables, profile }: PosProps) {
    // Un catalogue vide vient le plus souvent d'une lecture ratée : garder la copie précédente.
    if (products.length === 0) return
    await (await openDatabase()).put('register', { categories, products, tables, profile }, CURRENT)
    // Demande au navigateur de ne pas effacer ces données quand le disque se remplit.
    await navigator.storage?.persist?.()
}

export async function readRegister() {
    return (await openDatabase()).get('register', CURRENT)
}

export async function saveCart(profileId: string, { orderType, tableId, tableName, items, note, discount, submission }: SavedCart) {
    const db = await openDatabase()
    if (items.length === 0) await db.delete('carts', profileId)
    else await db.put('carts', { orderType, tableId, tableName, items, note, discount, submission }, profileId)
}

export async function readCart(profileId: string) {
    return (await openDatabase()).get('carts', profileId)
}

/** Crée l'identité de la caisse à la première lecture, une seule fois même avec deux onglets. */
export async function readTerminal(restaurantId: string) {
    const transaction = (await openDatabase()).transaction('terminals', 'readwrite')
    const terminal = await transaction.store.get(restaurantId) ?? { id: crypto.randomUUID(), number: null }
    await transaction.store.put(terminal, restaurantId)
    await transaction.done
    return terminal
}

/** Relit la fiche avant d'écrire : un autre onglet a pu y avancer les numéros provisoires. */
export async function saveTerminalNumber(restaurantId: string, terminal: Terminal, number: number) {
    const transaction = (await openDatabase()).transaction('terminals', 'readwrite')
    const registered: Terminal = { ...await transaction.store.get(restaurantId) ?? terminal, number }
    await transaction.store.put(registered, restaurantId)
    await transaction.done
    return registered
}

/** Commandes de cette caisse à encaisser, lues sur le serveur. Ce qui attend son envoi reste prioritaire. */
export async function saveOpenOrders(restaurantId: string, orders: PosOrder[]) {
    const transaction = (await openDatabase()).transaction(['sales', 'openOrders'], 'readwrite')
    const waiting = new Set((await transaction.objectStore('sales').getAll()).map(({ orderId }) => orderId))
    const openOrders = transaction.objectStore('openOrders')
    for await (const cursor of openOrders) {
        if (cursor.value.restaurant_id === restaurantId && !waiting.has(cursor.value.id)) await cursor.delete()
    }
    for (const order of orders) if (!waiting.has(order.id)) await openOrders.put(order)
    await transaction.done
}

export async function readOpenOrders(restaurantId: string) {
    const orders = await (await openDatabase()).getAll('openOrders')
    return orders.filter(({ restaurant_id }) => restaurant_id === restaurantId)
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
}

/** Payée ou annulée sur le serveur : ne plus la proposer à l'encaissement si Internet se coupe ensuite. */
export async function forgetOpenOrder(orderId: string) {
    await (await openDatabase()).delete('openOrders', orderId)
}

/** « strict » : la vente est sur le disque avant la réponse, une coupure de courant ne la perd pas. */
const MONEY = { durability: 'strict' } as const

/** Tout ou rien : une erreur en cours de route annule aussi ce qui était déjà écrit. */
async function commit<T>(transaction: { done: Promise<void>; abort: () => void }, write: () => Promise<T>) {
    // Une annulation fait aussi échouer `done` : l'erreur utile est celle de l'écriture.
    transaction.done.catch(() => {})
    try {
        const result = await write()
        await transaction.done
        return result
    } catch (error) {
        try { transaction.abort() } catch { /* Déjà annulée par le navigateur. */ }
        throw error
    }
}

/**
 * Garde une nouvelle commande et vide le panier dont elle vient : les deux, ou rien.
 * Rappelée pour la même commande, elle rend la première sans en créer une autre.
 */
export async function addOfflineOrder({ orderId, restaurantId, sellerId, cart, payment }: {
    orderId: string; restaurantId: string; sellerId: string; cart: SavedCart; payment: OfflinePayment | null
}) {
    const transaction = (await openDatabase()).transaction(['sales', 'openOrders', 'terminals', 'carts'], 'readwrite', MONEY)
    const [sales, terminals, carts] = [transaction.objectStore('sales'), transaction.objectStore('terminals'), transaction.objectStore('carts')]

    return commit(transaction, async () => {
        const known = await sales.index('id').get(orderId)
        if (known) return known.label
        const terminal = await terminals.get(restaurantId)
        if (!terminal || terminal.number === null) {
            throw new OfflineSaleError('Cette caisse n’a pas encore de numéro. Ouvrez-la une fois avec Internet pour vendre hors connexion.')
        }

        const lastOffline = (terminal.lastOffline ?? 0) + 1
        const label = `C${terminal.number}-${String(lastOffline).padStart(3, '0')}`
        const { orderType, tableId, tableName, note, items } = cart
        const soldAt = Date.now()
        const ticket = toOpenOrder(cart, {
            id: orderId, restaurant_id: restaurantId, terminal_id: terminal.id, order_number: null, offline_number: label, created_at: new Date(soldAt).toISOString(),
        })
        await terminals.put({ ...terminal, lastOffline }, restaurantId)
        await sales.add({
            id: orderId, orderId, restaurantId, sellerId, terminalId: terminal.id, label,
            tableLabel: orderType === 'TAKEAWAY' ? 'À emporter' : tableName || 'Table',
            total: ticket.total, discount: ticket.discount, soldAt, order: { orderType, tableId, note, items },
            method: payment?.method ?? null, received: payment?.received ?? null, ticket, attempts: 0, lastError: null,
        } as NewSale as OfflineSale)
        if (!payment) await transaction.objectStore('openOrders').put(ticket)
        // Un second onglet partage la même fiche : ne vider que le panier qui vient d'être vendu.
        if ((await carts.get(sellerId))?.submission?.orderId === orderId) await carts.delete(sellerId)
        return label
    })
}

/** Le numéro d'ordre est donné par la base locale. */
type NewSale = Omit<OfflineSale, 'sequence'>

/** Commande tirée d'un panier, telle que le serveur la rendrait : affichée et encaissée de la même façon. */
function toOpenOrder(cart: SavedCart, order: Pick<PosOrder, 'id' | 'restaurant_id' | 'terminal_id' | 'order_number' | 'offline_number' | 'created_at'>): PosOrder {
    const { orderType, tableId, tableName, note, items } = cart
    return {
        ...order, status: 'SENT_TO_KITCHEN', order_type: orderType, table_id: tableId, note,
        ...cartAmounts(cart),
        restaurant_tables: tableName ? { name: tableName } : null,
        order_items: items.map(({ productName, quantity, unitPrice, note }) => ({
            product_name: productName, quantity, unit_price: unitPrice, total: unitPrice * quantity, note: note ?? null,
        })),
    }
}

/** Commande que le serveur vient d'enregistrer : encaissable ici même si Internet se coupe aussitôt. */
export async function addOpenOrder(cart: SavedCart, order: Parameters<typeof toOpenOrder>[1]) {
    await (await openDatabase()).put('openOrders', toOpenOrder(cart, order))
}

/** Garde l'encaissement d'une commande de cette caisse, qui n'est alors plus à encaisser. `discount` : sa remise, changée ou non. */
export async function addOfflinePayment({ paymentId, orderId, sellerId, discount, method, received }: {
    paymentId: string; orderId: string; sellerId: string; discount: number
} & OfflinePayment) {
    const transaction = (await openDatabase()).transaction(['sales', 'openOrders'], 'readwrite', MONEY)
    const openOrders = transaction.objectStore('openOrders')

    await commit(transaction, async () => {
        const order = await openOrders.get(orderId)
        if (!order?.terminal_id) throw new OfflineSaleError('Hors connexion, cette caisse n’encaisse que ses propres commandes en attente.')
        const ticket = { ...order, discount, total: Number(order.subtotal) - discount }
        await transaction.objectStore('sales').add({
            id: paymentId, orderId, restaurantId: order.restaurant_id, sellerId, terminalId: order.terminal_id,
            label: orderLabel(order), tableLabel: order.order_type === 'TAKEAWAY' ? 'À emporter' : order.restaurant_tables?.name || 'Table',
            total: ticket.total, discount, soldAt: Date.now(), order: null, method, received, ticket, attempts: 0, lastError: null,
        } as NewSale as OfflineSale)
        await openOrders.delete(orderId)
    })
}

/** Toutes les ventes à envoyer, de tous les restaurants passés sur cet appareil, dans l'ordre. */
export async function readSales() {
    return (await openDatabase()).getAll('sales')
}

/** Paiement constaté par une vente gardée ici ; `null` : commande à payer. */
export const paymentOf = ({ method, received, total }: OfflineSale) =>
    method === null || received === null ? null : { method, amount: total, received_amount: received, change_amount: received - total }

/** Commande gardée ici, et son encaissement s'il a eu lieu. `null` si elle n'est plus sur cet appareil. */
export async function readTicket(restaurantId: string, orderId: string) {
    const db = await openDatabase()
    const sales = (await db.getAll('sales')).filter((sale) => sale.orderId === orderId)
    // Le dernier : la remise a pu changer à l'encaissement.
    const order = sales.at(-1)?.ticket ?? await db.get('openOrders', orderId)
    if (order?.restaurant_id !== restaurantId) return null
    const paid = sales.find(({ received }) => received !== null)
    return { ...order, payment: paid ? paymentOf(paid) : null }
}

/** À n'appeler qu'après la confirmation du serveur. */
export async function removeSale(sequence: number) {
    await (await openDatabase()).delete('sales', sequence)
}

export async function saveFailedAttempt(sale: OfflineSale, lastError: string) {
    await (await openDatabase()).put('sales', { ...sale, attempts: sale.attempts + 1, lastError })
}

/**
 * Efface tout, sauf les ventes à envoyer et les paniers sans réponse du serveur : ces ventes
 * ont eu lieu, elles doivent encore être enregistrées ou vérifiées.
 */
export async function clearLocalData() {
    const transaction = (await openDatabase()).transaction(['register', 'carts', 'openOrders'], 'readwrite')
    await transaction.objectStore('register').clear()
    await transaction.objectStore('openOrders').clear()
    for await (const cursor of transaction.objectStore('carts')) {
        if (!cursor.value.submission) await cursor.delete()
    }
    await transaction.done
}
