import { useOfflineSalesStore } from '@/stores/offline-sales-store'
import { useOrderStore } from '@/stores/order-store'
import type { Product, RestaurantTable } from '@/types'
import { clearLocalData, readCart, saveCart } from './db'
import type { SavedCart } from './db'

/** Ce que le vendeur doit savoir sur son panier. */
export type CartNotice =
    | 'restored'      // retrouvé tel quel
    | 'changed'       // retrouvé, mais des prix ou des produits ont changé
    | 'interrupted'   // retrouvé alors qu'il partait au serveur : à vérifier avant de continuer
    | 'other-tab'     // caisse déjà ouverte dans un autre onglet : panier non conservé
    | 'unavailable'   // stockage local refusé ou plein : panier non conservé

const LOCK_WAIT_MS = 1000

/** Vendeur dont le panier est en mémoire : changer de compte ne recharge pas la page. */
let owner: string | null = null

let lastSave: Promise<void> = Promise.resolve()
/** Attend que le panier soit écrit sur l'appareil. N'échoue jamais : sans stockage, la vente continue. */
export const cartSaved = () => lastSave

/** Aligne un panier sur le catalogue actuel : prix, produits et table. */
export function reconcileCart(cart: SavedCart, products: Product[], tables: RestaurantTable[]) {
    // Une vente déjà partie doit repartir à l'identique pour être reconnue par le serveur.
    if (cart.submission) return { cart, changed: false }
    // Une liste vide vient le plus souvent d'une lecture ratée : ne rien retirer sur cette base.
    const items = products.length === 0 ? cart.items : cart.items.flatMap((item) => {
        const product = products.find(({ id }) => id === item.productId)
        return product ? [{ ...item, productName: product.name, unitPrice: Number(product.price) }] : []
    })
    const tableGone = cart.tableId !== null && tables.length > 0 && !tables.some(({ id }) => id === cart.tableId)
    const changed = tableGone
        || items.length !== cart.items.length
        || items.some((item, index) => item.unitPrice !== cart.items[index].unitPrice)

    return { cart: { ...cart, items, ...(tableGone ? { tableId: null, tableName: null } : {}) }, changed }
}

/**
 * Un seul onglet conserve le panier : recopié dans un second, il pourrait être
 * encaissé deux fois. Échoue si un autre onglet garde le verrou.
 */
function withCartLock(profileId: string, run: () => Promise<void>) {
    if (!navigator.locks) return run()
    const waiting = new AbortController()
    // L'attente laisse le temps à une page rechargée de rendre le verrou.
    const timer = setTimeout(() => waiting.abort(), LOCK_WAIT_MS)
    return navigator.locks.request(`rohaty-cart:${profileId}`, { signal: waiting.signal }, () => {
        clearTimeout(timer)
        return run()
    })
}

/**
 * Rend au vendeur son panier, puis l'enregistre à chaque modification.
 * `onNotice` est appelé une fois le panier prêt (`null` : rien à signaler).
 * Renvoie la fonction d'arrêt.
 */
export function keepCart(
    profileId: string, products: Product[], tables: RestaurantTable[], onNotice: (notice: CartNotice | null) => void
) {
    const store = useOrderStore
    if (owner !== profileId) store.getState().clearOrder()
    owner = profileId

    let stopped = false
    let unsubscribe = () => {}
    let release = () => {}
    const untilStopped = new Promise<void>((resolve) => { release = resolve })

    let warned = false
    const warnUnavailable = (error: unknown) => {
        console.error('Panier non conservé', error)
        if (!warned && !stopped) onNotice('unavailable')
        warned = true
    }
    const save = () => { lastSave = saveCart(profileId, store.getState()).catch(warnUnavailable) }

    const align = (current: SavedCart, unchanged: CartNotice | null) => {
        const { cart, changed } = reconcileCart(current, products, tables)
        store.setState(cart)
        return cart.submission ? 'interrupted' : changed ? 'changed' : unchanged
    }
    // Retour sur la caisse ou catalogue relu, sans rechargement : le panier en mémoire est le bon.
    const inMemory = store.getState().items.length > 0
    let notice = inMemory ? align(store.getState(), null) : null

    const run = async () => {
        if (stopped) return
        if (!inMemory) {
            let saved
            try {
                saved = await readCart(profileId)
            } catch (error) {
                return warnUnavailable(error)
            }
            if (stopped) return
            if (saved) notice = align(saved, 'restored')
        }
        unsubscribe = store.subscribe(save)
        save()
        onNotice(notice)
        await untilStopped
    }

    withCartLock(profileId, run).catch(() => { if (!stopped) onNotice(notice ?? 'other-tab') })

    return () => {
        stopped = true
        unsubscribe()
        release()
    }
}

/**
 * Déconnexion volontaire : la personne suivante ne doit rien retrouver sur cet appareil.
 * Une vente à vérifier est gardée, mais seul son vendeur la reverra. Les ventes à envoyer
 * restent aussi : elles partiront avec le prochain compte du même restaurant.
 */
export function forgetRegister(event: { preventDefault: () => void }) {
    const waiting = useOfflineSalesStore.getState().sales.length
    if (waiting > 0 && !window.confirm(`Ventes hors connexion pas encore envoyées : ${waiting}. Elles resteront sur cet appareil jusqu’à la prochaine connexion d’un compte de ce restaurant. Se déconnecter quand même ?`)) {
        event.preventDefault()
        return
    }
    const { submission, clearOrder } = useOrderStore.getState()
    if (!submission) clearOrder()
    clearLocalData().catch((error) => console.error('Données locales non effacées', error))
}
