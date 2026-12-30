import { describe, expect, it } from 'vitest'
import { BrowserOnlyError, buildReceipt } from '@/lib/printing/escpos'
import { kitchenTicketOf, lastPayment, receiptOf } from '@/lib/printing/ticket'
import type { PosOrder } from '@/types'

/** Tickets refaits à partir d'une commande enregistrée, et non du panier. */

const order: PosOrder = {
    id: 'o1', restaurant_id: 'r1', terminal_id: 't1', order_number: 45, offline_number: 'C1-007', status: 'PAID', order_type: 'DINE_IN', table_id: 'tb1', note: null,
    subtotal: 1600, discount: 160, total: 1440, created_at: '2026-12-30T16:06:12Z', restaurant_tables: { name: 'Table 1' },
    order_items: [{ product_name: 'Halwa maison', quantity: 2, unit_price: 800, total: 1600, note: 'à part' }],
    payments: [
        { method: 'CASH', amount: 1440, received_amount: 2000, change_amount: 560, created_at: '2026-12-30T16:08:00Z' },
        { method: 'WAAFI', amount: 1440, received_amount: 1440, change_amount: 0, created_at: '2026-12-30T16:07:00Z' },
    ],
}
const restaurant = { restaurantName: 'Resto Test', currency: 'FDJ' }

describe('ticket d’une commande enregistrée', () => {
    it('reprend le dernier paiement, la remise et les deux numéros, sans ouvrir le tiroir', () => {
        const ticket = receiptOf(order, lastPayment(order), restaurant)
        expect(ticket).toMatchObject({
            orderLabel: '#45 (C1-007)', tableLabel: 'Table 1', subtotal: 1600, discount: 160, total: 1440, paymentMethod: 'CASH', receivedAmount: 2000, changeAmount: 560,
            items: [{ name: 'Halwa maison', quantity: 2, total: 1600, note: 'à part' }],
        })
        expect(buildReceipt(ticket)).not.toContain('\x1Bp')
    })

    it('laisse au navigateur une commande dont le paiement est introuvable', () => {
        expect(lastPayment({ ...order, payments: undefined })).toBeNull()
        expect(() => receiptOf(order, null, restaurant)).toThrow(BrowserOnlyError)
    })

    it('écrit « À emporter » pour la cuisine', () => {
        expect(kitchenTicketOf({ ...order, order_type: 'TAKEAWAY', restaurant_tables: null }, 'Resto Test').tableLabel).toBe('À emporter')
    })
})
