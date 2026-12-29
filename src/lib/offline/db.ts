import { openDB } from 'idb'
import type { DBSchema, IDBPDatabase } from 'idb'
import type { OrderType } from '@/lib/constants'
import type { CartItem, PosProps, Submission } from '@/types'

export interface SavedCart {
    orderType: OrderType
    tableId: string | null
    tableName: string | null
    items: CartItem[]
    note: string
    /** Présente si la vente est partie au serveur sans réponse connue : elle a peut-être été enregistrée. */
    submission: Submission | null
}

export interface Terminal {
    id: string
    /** Donné par le serveur à la première connexion. */
    number: number | null
}

/**
 * Base locale de la caisse, dans ce navigateur. Elle ne contient aucune vente :
 * seulement de quoi rouvrir la caisse sans Internet et ne pas perdre un panier.
 */
interface PosDatabase extends DBSchema {
    /** Une seule fiche : la dernière caisse ouverte ici. Un autre restaurant la remplace. */
    register: { key: string; value: PosProps }
    /** Un panier par vendeur (clé : profil), jamais montré à un autre. */
    carts: { key: string; value: SavedCart }
    /** Identité de cette caisse dans chaque restaurant ; elle survit à la déconnexion. */
    terminals: { key: string; value: Terminal }
}

const OPEN_TIMEOUT_MS = 3000
const CURRENT = 'current'

let database: Promise<IDBPDatabase<PosDatabase>> | null = null

function openDatabase() {
    if (database) return database
    const forget = () => { database = null }

    const opening = openDB<PosDatabase>('rohaty-pos', 2, {
        upgrade(db, oldVersion) {
            if (oldVersion < 1) {
                db.createObjectStore('register')
                db.createObjectStore('carts')
            }
            if (oldVersion < 2) db.createObjectStore('terminals')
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

export async function saveCart(profileId: string, { orderType, tableId, tableName, items, note, submission }: SavedCart) {
    const db = await openDatabase()
    if (items.length === 0) await db.delete('carts', profileId)
    else await db.put('carts', { orderType, tableId, tableName, items, note, submission }, profileId)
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

export async function saveTerminal(restaurantId: string, terminal: Terminal) {
    await (await openDatabase()).put('terminals', terminal, restaurantId)
}

/** Efface tout, sauf les ventes sans réponse du serveur : leur vendeur doit encore les vérifier. */
export async function clearLocalData() {
    const transaction = (await openDatabase()).transaction(['register', 'carts'], 'readwrite')
    await transaction.objectStore('register').clear()
    for await (const cursor of transaction.objectStore('carts')) {
        if (!cursor.value.submission) await cursor.delete()
    }
    await transaction.done
}
