import { beforeEach, describe, expect, it } from 'vitest'
import { useOrderStore } from '@/stores/order-store'

const samboussa = { productId: 'p1', productName: 'Samboussa', unitPrice: 900 }
const jus = { productId: 'p2', productName: 'Jus de mangue', unitPrice: 800 }

const store = () => useOrderStore.getState()

describe('panier POS', () => {
  beforeEach(() => store().clearOrder())

  it('regroupe un même produit sur une seule ligne', () => {
    store().addItem(samboussa)
    store().addItem(samboussa)
    store().addItem(jus)

    expect(store().items).toEqual([
      { ...samboussa, quantity: 2 },
      { ...jus, quantity: 1 },
    ])
    expect(store().getTotal()).toBe(2600)
  })

  it('modifie une quantité et retire la ligne à zéro', () => {
    store().addItem(samboussa)
    store().updateQuantity('p1', 5)
    expect(store().getTotal()).toBe(4500)

    store().updateQuantity('p1', 0)
    expect(store().items).toEqual([])
  })

  it('supprime une ligne sans toucher aux autres', () => {
    store().addItem(samboussa)
    store().addItem(jus)
    store().removeItem('p1')

    expect(store().items.map((item) => item.productId)).toEqual(['p2'])
  })

  it('choisir une table repasse en service sur place', () => {
    store().setOrderType('TAKEAWAY')
    store().setTable('t1', 'Table 1')

    expect(store()).toMatchObject({ orderType: 'DINE_IN', tableId: 't1', tableName: 'Table 1' })
  })

  it('passer à emporter libère la table', () => {
    store().setTable('t1', 'Table 1')
    store().setOrderType('TAKEAWAY')

    expect(store()).toMatchObject({ orderType: 'TAKEAWAY', tableId: null, tableName: null })
  })

  it('vide entièrement la commande', () => {
    store().addItem(samboussa)
    store().setNote('sans oignons')
    store().setTable('t1', 'Table 1')
    store().clearOrder()

    expect(store()).toMatchObject({ items: [], note: '', tableId: null, orderType: 'DINE_IN' })
  })
})
