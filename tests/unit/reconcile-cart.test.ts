import { describe, expect, it } from 'vitest'
import { reconcileCart } from '@/lib/offline/cart'
import type { SavedCart } from '@/lib/offline/db'
import type { Product } from '@/types'

const product = (id: string, price: number | string) => ({ id, name: id, price, description: null, image_url: null, category_id: 'c' }) as Product
const cart: SavedCart = {
  orderType: 'DINE_IN', tableId: 't1', tableName: 'Table 1', note: 'sans sel', submission: null,
  items: [
    { productId: 'riz', productName: 'riz', unitPrice: 2300, quantity: 2 },
    { productId: 'jus', productName: 'jus', unitPrice: 800, quantity: 1 },
  ],
}
const tables = [{ id: 't1', name: 'Table 1' }]

describe('panier retrouvé', () => {
  it('reste identique quand rien n’a changé, même si le prix arrive en texte', () => {
    expect(reconcileCart(cart, [product('riz', '2300.00'), product('jus', 800)], tables)).toEqual({ cart, changed: false })
  })

  it('prend le prix actuel et le signale', () => {
    const { cart: updated, changed } = reconcileCart(cart, [product('riz', 2500), product('jus', 800)], tables)
    expect(changed).toBe(true)
    expect(updated.items[0]).toMatchObject({ unitPrice: 2500, quantity: 2 })
  })

  it('retire un produit qui n’est plus vendu et le signale', () => {
    const { cart: updated, changed } = reconcileCart(cart, [product('jus', 800)], tables)
    expect(changed).toBe(true)
    expect(updated.items.map(({ productId }) => productId)).toEqual(['jus'])
  })

  it('libère une table supprimée', () => {
    const { cart: updated, changed } = reconcileCart(cart, [product('riz', 2300), product('jus', 800)], [{ id: 't2', name: 'Table 2' }])
    expect(changed).toBe(true)
    expect(updated).toMatchObject({ tableId: null, tableName: null })
  })

  it('ne touche pas à une vente déjà partie au serveur : elle doit repartir à l’identique', () => {
    const sent: SavedCart = { ...cart, submission: { orderId: 'vente-1', method: 'CASH', received: 6000 } }
    expect(reconcileCart(sent, [product('riz', 9999)], [{ id: 't2', name: 'Table 2' }])).toEqual({ cart: sent, changed: false })
  })

  it('ne vide pas le panier si le catalogue n’a pas pu être lu', () => {
    expect(reconcileCart(cart, [], [])).toEqual({ cart, changed: false })
  })
})
