import { useCustomerDisplayStore } from '@/stores/customer-display-store'
import { cartAmounts } from '@/lib/discount'
import { useOrderStore } from '@/stores/order-store'
import { displayChannelName } from './state'
import type { DisplayMessage, DisplayState } from './state'

/** État à afficher, toujours déduit du panier de la caisse : il n'existe pas de second panier. */
export function getDisplayState(): DisplayState {
    const { order, payment } = useCustomerDisplayStore.getState()
    if (payment) return { status: 'paid', payment }
    if (order) return { status: 'order', order }

    const { items, discount } = useOrderStore.getState()
    if (items.length === 0) return { status: 'idle' }

    return {
        status: 'order',
        order: {
            lines: items.map(({ productName, quantity, unitPrice }) => ({
                name: productName, quantity, unitPrice, total: unitPrice * quantity,
            })),
            ...cartAmounts({ items, discount }), tax: 0,
        },
    }
}

/**
 * Diffuse l'état de la caisse aux écrans clients ouverts dans ce navigateur.
 * Renvoie la fonction d'arrêt. Sans BroadcastChannel, la caisse fonctionne
 * normalement, simplement sans écran client.
 */
export function publishCustomerDisplay(restaurantId: string) {
    if (!('BroadcastChannel' in window)) return

    const channel = new BroadcastChannel(displayChannelName(restaurantId))
    const send = (state: DisplayState) => channel.postMessage({ type: 'state', state } satisfies DisplayMessage)
    const publish = () => send(getDisplayState())
    const leave = () => send({ status: 'idle' })

    channel.onmessage = ({ data }: MessageEvent<DisplayMessage>) => { if (data.type === 'hello') publish() }
    const stopCart = useOrderStore.subscribe(publish)
    const stopDisplay = useCustomerDisplayStore.subscribe(publish)
    // Caisse fermée ou rechargée : le client ne doit pas garder un ancien total sous les yeux.
    window.addEventListener('pagehide', leave)
    window.addEventListener('pageshow', publish)
    publish()

    return () => {
        leave()
        stopCart()
        stopDisplay()
        window.removeEventListener('pagehide', leave)
        window.removeEventListener('pageshow', publish)
        channel.close()
    }
}
