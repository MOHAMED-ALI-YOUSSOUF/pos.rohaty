import { describe, expect, it } from 'vitest'
import { isSaleRefusal, isUncertain, saleErrorMessage } from '@/lib/services/sale-rpc'

describe('réponse à une vente', () => {
  it.each([
    ['réseau coupé ou délai dépassé', { code: '', message: 'TypeError: Failed to fetch' }],
    ['erreur d’une passerelle, sans code', { message: '<html>502</html>' }],
    ['connexion à la base perdue', { code: '08006' }],
    ['base arrêtée', { code: '57P01' }],
    ['base injoignable', { code: 'PGRST001' }],
    ['erreur inconnue', undefined],
  ])('incertaine : %s', (_, error) => expect(isUncertain(error)).toBe(true))

  it.each([
    ['refus prévu', { code: 'P0001', message: 'PRICE_CHANGED' }],
    ['droits insuffisants', { code: '42501' }],
    ['session expirée', { code: 'PGRST301' }],
    ['requête trop longue, annulée par la base', { code: '57014' }],
    ['valeur invalide', { code: '22P02' }],
  ])('refusée, rien n’est enregistré : %s', (_, error) => expect(isUncertain(error)).toBe(false))

  it('seul un refus de la vente elle-même prouve qu’un premier envoi n’a rien enregistré', () => {
    expect(isSaleRefusal({ code: 'P0001', message: 'PRICE_CHANGED' })).toBe(true)
    expect(isSaleRefusal({ code: 'PGRST301' })).toBe(false)
    expect(isSaleRefusal({ code: '42501', message: 'NOT_ALLOWED' })).toBe(false)
    expect(isSaleRefusal(undefined)).toBe(false)
  })

  it('dit au vendeur ce qui bloque, en nommant le produit', () => {
    expect(saleErrorMessage({ code: 'P0001', message: 'PRICE_CHANGED', details: 'Riz' })).toBe('Vente non enregistrée : un prix a changé (Riz).')
    expect(saleErrorMessage({ code: 'P0001', message: 'ORDER_ALREADY_PAID', details: null })).toBe('Cette commande est déjà payée.')
    expect(saleErrorMessage({ code: '42501', message: 'permission denied for function create_order' })).toMatch(/Reconnectez-vous/)
  })
})
