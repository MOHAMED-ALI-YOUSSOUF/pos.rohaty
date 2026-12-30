import { describe, expect, it } from 'vitest'
import { buildDrawerOpening, buildKitchenTicket, buildReceipt, buildTest } from '@/lib/printing/escpos'

/** Ce que l'imprimante thermique reçoit : rien ne doit y manquer, ni dépasser du papier. */

const order = { restaurantName: 'Café Al-Baraka', orderLabel: '#45', tableLabel: 'À emporter', createdAt: '2026-12-30T12:03:00Z' }
const receipt = (extra = {}) => buildReceipt({
    ...order, currency: 'FDJ', subtotal: 21000, discount: 0, total: 21000, paymentMethod: 'CASH', receivedAmount: 25000, changeAmount: 4000,
    items: [{ name: 'Brochettes de bœuf', quantity: 2, total: 5000 }, { name: 'Poulet grillé entier avec frites et salade', quantity: 1, total: 14500 }, { name: '½ pıssa à l’ananas', quantity: 1, total: 1500 }], ...extra,
})
const kitchen = (extra = {}) => buildKitchenTicket({ ...order, items: [{ name: 'Brochettes de bœuf', quantity: 2, note: 'Bien cuit, sans oignons' }], ...extra })

const BIG = '\x1B!\x38'
/** Lignes imprimées, sans leurs commandes. */
const rowsOf = (job: string) => job.replace(/\x1B@|\x1B!.|\x1DVB\x00|\x1Bp[\x00\x01]../g, '').split('\n')
const textOf = (job: string) => rowsOf(job).join(' ').replace(/ +/g, ' ')

describe('tickets thermiques', () => {
    it('garde toutes les lettres, avec un caractère que toute imprimante connaît', () => {
        for (const job of [receipt(), kitchen(), buildTest()]) expect(job).toMatch(/^[\x00-\x7E]*$/)
        expect(textOf(receipt())).toContain('2x Brochettes de boeuf 5 000 FDJ')
        expect(textOf(receipt())).toContain('1x 1/2 pissa a l\'ananas 1 500 FDJ')
        expect(textOf(receipt())).toMatch(/TOTAL 21 000 FDJ .*Paiement Especes Recu 25 000 FDJ Rendu 4 000 FDJ .*Merci et a bientot !/)
        expect(textOf(kitchen())).toContain('2x BROCHETTES DE BOEUF NOTE: Bien cuit, sans oignons')
    })

    it('passe à la ligne au lieu de couper un nom, une note ou une table', () => {
        expect(rowsOf(receipt())).toEqual(expect.arrayContaining(['1x Poulet grille entier avec    14 500 FDJ', '   frites et salade']))
        // En cuisine, la suite du nom ne doit pas passer pour un autre plat.
        expect(rowsOf(kitchen({ items: [{ name: 'Poulet grillé entier avec frites et salade', quantity: 1 }] }))).toContain('   SALADE')
        const long = kitchen({ tableLabel: 'Terrasse côté jardin, grande table', note: 'Anniversaire : apporter le gâteau après le plat, avec des bougies' })
        expect(textOf(long)).toContain('TERRASSE COTE JARDIN, GRANDE TABLE')
        expect(textOf(long)).toContain('NOTE COMMANDE: ANNIVERSAIRE : APPORTER LE GATEAU APRES LE PLAT, AVEC DES BOUGIES')
    })

    it('tient dans la largeur du papier, même en grands caractères', () => {
        const word = 'Anticonstitutionnellement'.repeat(3)
        const jobs = [receipt(), kitchen(), buildTest(), kitchen({ restaurantName: word, orderLabel: 'C12-0345', tableLabel: word, note: word, items: [{ name: word, quantity: 12, note: word }] })]
        for (const row of jobs.flatMap((job) => job.split('\n'))) {
            const [text] = rowsOf(row)
            expect(text.length, text).toBeLessThanOrEqual(row.includes(BIG) ? 21 : 42)
        }
    })

    it('avance le papier jusqu’à la lame avant de couper', () => {
        for (const job of [receipt(), kitchen(), buildTest()]) {
            expect(job.startsWith('\x1B@')).toBe(true)
            expect(job.endsWith('\n\n\n\x1DVB\x00')).toBe(true)
        }
    })

    it('montre la remise entre le sous-total et le total', () => {
        expect(textOf(receipt({ discount: 1000, total: 20000 }))).toMatch(/Sous-total 21 000 FDJ Remise -1 000 FDJ TOTAL 20 000 FDJ/)
        expect(textOf(receipt())).not.toContain('Remise')
    })

    it('ouvre le tiroir-caisse seulement si on le demande, avant d’imprimer et sans rien écrire', () => {
        const pulse = '\x1Bp\x00\x19\x78\x1Bp\x01\x19\x78'
        expect(receipt({ openDrawer: true })).toBe(receipt().replace('\x1B@', `\x1B@${pulse}`))
        expect(receipt()).not.toContain('\x1Bp')
        expect(buildDrawerOpening()).toBe(`\x1B@${pulse}`)
    })

    it('refuse un texte qui disparaîtrait en entier, mais garde la partie lisible d’un nom', () => {
        expect(() => kitchen({ items: [{ name: 'قهوة', quantity: 1 }] })).toThrow(/قهوة.*ticket du navigateur/)
        expect(() => kitchen({ note: 'بدون بصل' })).toThrow(/ticket du navigateur/)
        expect(textOf(kitchen({ items: [{ name: 'Café قهوة', quantity: 1 }] }))).toContain('1x CAFE ')
        // Un nom de restaurant ou un émoji ne doit pas priver de ticket.
        expect(textOf(kitchen({ restaurantName: 'مطعم', note: '👍' }))).toContain('2x BROCHETTES DE BOEUF')
    })
})
