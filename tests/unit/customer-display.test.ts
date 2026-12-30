import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getDisplayState } from '@/lib/customer-display/publish'
import { displayChannelName, findChangedLine } from '@/lib/customer-display/state'
import { useCustomerDisplayStore } from '@/stores/customer-display-store'
import { useOrderStore } from '@/stores/order-store'

const cart = () => useOrderStore.getState()
const display = () => useCustomerDisplayStore.getState()
const pendingOrder = { lines: [], subtotal: 900, discount: 100, tax: 0, total: 800 }

beforeEach(() => {
    vi.useFakeTimers()
    cart().clearOrder()
    useCustomerDisplayStore.setState({ order: null, payment: null })
})
afterEach(() => { vi.useRealTimers() })

describe('état envoyé à l’écran client', () => {
    it('affiche l’accueil quand le panier est vide', () => {
        expect(getDisplayState()).toEqual({ status: 'idle' })
    })

    it('suit le panier sans divulguer identifiants, notes ni table', () => {
        cart().addItem({ productId: 'secret-id', productName: 'Riz', unitPrice: 500 })
        cart().addItem({ productId: 'secret-id', productName: 'Riz', unitPrice: 500 })
        cart().setItemNote('secret-id', 'note interne')
        cart().setNote('client difficile')
        cart().setTable('t1', 'Table 1')

        // toEqual strict : tout champ supplémentaire ferait échouer le test.
        expect(getDisplayState()).toStrictEqual({
            status: 'order',
            order: { lines: [{ name: 'Riz', quantity: 2, unitPrice: 500, total: 1000 }], subtotal: 1000, discount: 0, tax: 0, total: 1000 },
        })
    })

    it('montre la commande en attente à encaisser, puis revient au panier', () => {
        cart().addItem({ productId: 'a', productName: 'Jus', unitPrice: 300 })
        display().showOrder(pendingOrder)
        expect(getDisplayState()).toEqual({ status: 'order', order: pendingOrder })

        display().hideOrder()
        expect(getDisplayState()).toMatchObject({ order: { total: 300 } })
    })

    it('confirme le paiement quelques secondes, même après fermeture de la commande', () => {
        display().showOrder(pendingOrder)
        display().showPayment({ total: 800, received: 1000, change: 200 })
        display().hideOrder()
        expect(getDisplayState()).toEqual({ status: 'paid', payment: { total: 800, received: 1000, change: 200 } })

        vi.advanceTimersByTime(8000)
        expect(getDisplayState()).toEqual({ status: 'idle' })
    })

    it('un ancien délai n’efface pas le paiement suivant', () => {
        display().showPayment({ total: 1, received: 1, change: 0 })
        vi.advanceTimersByTime(7000)
        display().showPayment({ total: 2, received: 2, change: 0 })
        vi.advanceTimersByTime(2000)
        expect(getDisplayState()).toMatchObject({ status: 'paid', payment: { total: 2 } })
    })
})

it('chaque restaurant a son propre canal', () => {
    expect(displayChannelName('resto-a')).not.toBe(displayChannelName('resto-b'))
})

it('repère la ligne à mettre en évidence', () => {
    const riz = { name: 'Riz', quantity: 1, unitPrice: 1, total: 1 }
    const jus = { name: 'Jus', quantity: 1, unitPrice: 1, total: 1 }
    expect(findChangedLine([riz], [riz, jus])).toBe(1)
    expect(findChangedLine([riz, jus], [{ ...riz, quantity: 2 }, jus])).toBe(0)
    expect(findChangedLine([riz, jus], [riz])).toBe(-1)
})
