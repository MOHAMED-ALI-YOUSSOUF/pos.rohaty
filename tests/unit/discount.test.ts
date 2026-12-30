import { describe, expect, it } from 'vitest'
import { cartAmounts, discountAmount, discountLimit } from '@/lib/discount'
import { ERASE, pressKey, suggestCash } from '@/lib/numeric-pad'

describe('remise', () => {
  it('le gérant n’a pas de plafond, le caissier a celui du restaurant, le serveur n’en fait aucune', () => {
    expect(discountLimit({ role: 'OWNER', cashierDiscountLimit: 10 })).toBe(100)
    expect(discountLimit({ role: 'CASHIER', cashierDiscountLimit: 10 })).toBe(10)
    expect(discountLimit({ role: 'WAITER', cashierDiscountLimit: 10 })).toBe(0)
    // Copie locale faite par une version sans remise.
    expect(discountLimit({ role: 'CASHIER' } as Parameters<typeof discountLimit>[0])).toBe(0)
  })

  it.each([
    ['percent', 10, 100, 2333, 233],   // arrondie vers le bas : jamais plus que 10 %
    ['percent', 100, 100, 2300, 2300], // commande offerte
    ['percent', 50, 10, 2300, 230],    // plafond baissé depuis la saisie
    ['amount', 500, 100, 2300, 500],
    ['amount', 500, 100, 300, 300],    // articles retirés : jamais de total négatif
    ['amount', 500, 10, 2300, 230],
    ['amount', -500, 100, 2300, 0],
  ] as const)('%s de %d, plafond %d %%, sur %d : %d', (kind, value, limit, subtotal, expected) => {
    expect(discountAmount({ kind, value, limit }, subtotal)).toBe(expected)
  })

  it('le total est toujours le sous-total moins la remise', () => {
    const items = [{ productId: 'p', productName: 'Riz', unitPrice: 2300, quantity: 2 }]
    expect(cartAmounts({ items, discount: { kind: 'percent', value: 15, limit: 100 } })).toEqual({ subtotal: 4600, discount: 690, total: 3910 })
    // Panier gardé par une version sans remise.
    expect(cartAmounts({ items })).toEqual({ subtotal: 4600, discount: 0, total: 4600 })
  })
})

describe('pavé tactile', () => {
  const type = (keys: Parameters<typeof pressKey>[1][], start = '') => keys.reduce<string>(pressKey, start)

  it('écrit, double les zéros et efface', () => {
    expect(type(['2', '5', '00'])).toBe('2500')
    expect(type(['2', '5', ERASE, '0'])).toBe('20')
    expect(type([ERASE])).toBe('')
  })

  it('ne commence pas par des zéros et s’arrête à neuf chiffres', () => {
    expect(type(['00', '5'])).toBe('5')
    expect(type(['0'])).toBe('0')
    expect(type(['1'], '123456789')).toBe('123456789')
    expect(type(['00'], '12345678')).toBe('12345678')
  })

  it('propose le montant exact, puis les billets qui le couvrent', () => {
    expect(suggestCash(2300, 'FDJ')).toEqual([2300, 3000, 5000, 10000])
    expect(suggestCash(800, 'FDJ')).toEqual([800, 1000, 2000, 5000])
    expect(suggestCash(10000, 'FDJ')).toEqual([10000])
    expect(suggestCash(12500, 'FDJ')).toEqual([12500, 13000, 15000, 20000])
    expect(suggestCash(0, 'FDJ')).toEqual([0])
    expect(suggestCash(25, 'EUR')).toEqual([25])
  })
})
