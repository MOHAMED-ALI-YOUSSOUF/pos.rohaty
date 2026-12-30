import { beforeEach, describe, expect, it } from 'vitest'
import { useOrderStore } from '@/stores/order-store'

const samboussa = { productId: 'p1', productName: 'Samboussa', unitPrice: 900 }
const jus = { productId: 'p2', productName: 'Jus de mangue', unitPrice: 800 }

const store = () => useOrderStore.getState()

/** 1 700 avant remise. */
const fill = () => { store().addItem(samboussa); store().addItem(jus) }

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

  it('une remise en pourcentage suit le panier', () => {
    fill()
    store().setDiscount({ kind: 'percent', value: 10, limit: 100 })
    expect(store().getTotal()).toBe(1530)
    store().updateQuantity('p1', 2)
    expect(store().getTotal()).toBe(2340)
  })

  it('un panier vidé perd sa remise : elle ne passe pas au client suivant', () => {
    fill()
    store().setDiscount({ kind: 'amount', value: 500, limit: 100 })
    store().removeItem('p1')
    expect(store().getTotal()).toBe(300)
    store().updateQuantity('p2', 0)
    store().addItem(samboussa)
    expect(store()).toMatchObject({ discount: null })
    expect(store().getTotal()).toBe(900)
  })

  it('vide entièrement la commande', () => {
    store().addItem(samboussa)
    store().setDiscount({ kind: 'percent', value: 10, limit: 100 })
    store().setNote('sans oignons')
    store().setTable('t1', 'Table 1')
    store().clearOrder()

    expect(store()).toMatchObject({ items: [], discount: null, note: '', tableId: null, orderType: 'DINE_IN' })
  })
})
