import { describe, expect, it } from 'vitest'
import { PAYMENT_METHODS, normalizePaymentMethods } from '@/lib/constants'
import { formatPrice } from '@/lib/formatters'

describe('normalizePaymentMethods', () => {
  it('conserve les modes connus, sans doublon', () => {
    expect(normalizePaymentMethods(['WAAFI', 'CASH', 'WAAFI', 'BITCOIN'])).toEqual(['WAAFI', 'CASH'])
  })

  it('propose tous les modes quand rien n’est configuré', () => {
    const all = PAYMENT_METHODS.map(({ id }) => id)
    expect(normalizePaymentMethods(null)).toEqual(all)
    expect(normalizePaymentMethods([])).toEqual(all)
  })
})

describe('formatPrice', () => {
  it('affiche un montant sans décimale avec la devise', () => {
    // Intl utilise une espace insécable étroite comme séparateur de milliers.
    expect(formatPrice(12500).replace(/\s/g, ' ')).toBe('12 500 FDJ')
    expect(formatPrice(900, 'USD')).toBe('900 USD')
  })
})
