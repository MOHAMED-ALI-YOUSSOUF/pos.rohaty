import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { retryDelay } from '@/lib/offline/sync'
import { orderLabel, ticketNumber } from '@/lib/order-label'
import { isAccountRefusal, isUncertain, saleErrorMessage } from '@/lib/services/sale-rpc'
import { describeIssue, isPaymentConflict } from '@/lib/sync-issues'
import type { SyncIssue } from '@/lib/sync-issues'

const migration = readFileSync(new URL('../../supabase/migrations/202612300002_offline_payment_methods.sql', import.meta.url), 'utf8')

describe('envoi des ventes hors connexion', () => {
  it('réessaie de plus en plus lentement, sans jamais dépasser 6 minutes', () => {
    for (const [failures, seconds] of [[1, 5], [2, 10], [4, 40], [7, 300], [500, 300]]) {
      const delay = retryDelay(failures) / 1000
      expect(delay).toBeGreaterThanOrEqual(seconds * 0.8)
      expect(delay).toBeLessThanOrEqual(seconds * 1.2)
    }
  })

  it('s’arrête pour un compte en cause, pas pour une vente refusée', () => {
    expect(isAccountRefusal({ code: 'PGRST301' })).toBe(true)
    expect(isAccountRefusal({ code: '42501', message: 'NOT_ALLOWED' })).toBe(true)
    expect(isAccountRefusal({ code: 'P0001', message: 'INVALID_ORDER' })).toBe(false)
    expect(isAccountRefusal(undefined)).toBe(false)
  })

  it('dit clairement qu’une base pas encore mise à jour garde les ventes sur la caisse', () => {
    const missing = { code: 'PGRST202', message: 'Could not find the function' }
    expect(isUncertain(missing)).toBe(false)
    expect(saleErrorMessage(missing)).toMatch(/pas encore prêt à recevoir/)
    expect(saleErrorMessage({ code: 'P0001', message: 'OTHER_RESTAURANT' })).toMatch(/autre restaurant/)
  })
})

describe('numéro de commande', () => {
  it('officiel dès que le serveur l’a donné, provisoire avant', () => {
    expect(orderLabel({ order_number: null, offline_number: 'C1-007' })).toBe('C1-007')
    expect(orderLabel({ order_number: 58, offline_number: 'C1-007' })).toBe('#58')
    expect(orderLabel({ order_number: 58 })).toBe('#58')
  })

  it('les deux sur un ticket réimprimé après l’envoi', () => {
    expect(ticketNumber({ order_number: null, offline_number: 'C1-007' })).toBe('C1-007')
    expect(ticketNumber({ order_number: 58, offline_number: 'C1-007' })).toBe('#58 (C1-007)')
    expect(ticketNumber({ order_number: 58 })).toBe('#58')
  })
})

describe('ventes à vérifier', () => {
  const codes = [...new Set([...migration.matchAll(/'code', (?:case .*? then )?'([A-Z_]+)'(?: else '([A-Z_]+)')?/g)].flatMap(([, first, second]) => [first, second]).filter(Boolean))]

  it('chaque signalement du serveur a une explication pour le gérant', () => {
    expect(codes).toHaveLength(6)
    for (const code of codes) expect(describeIssue({ code, detail: 'Riz' } as SyncIssue, '3 000 FDJ', 'CASH'), code).toBeTruthy()
  })

  it('seul un paiement reçu en trop est annoncé comme non compté, avec son moyen', () => {
    expect(codes.filter((code) => isPaymentConflict({ code, detail: null } as SyncIssue)).sort()).toEqual(['ORDER_ALREADY_PAID', 'ORDER_CANCELLED'])
    expect(describeIssue({ code: 'ORDER_ALREADY_PAID', detail: null }, '3 000 FDJ', 'CASH')).toMatch(/^3 000 FDJ reçus en espèces.*pas comptée/)
    expect(describeIssue({ code: 'ORDER_CANCELLED', detail: null }, '3 000 FDJ', 'WAAFI')).toMatch(/^3 000 FDJ reçus \(Waafi\) alors que la commande était annulée/)
  })
})
