import type { SupabaseClient } from '@supabase/supabase-js'
import type { OrderStatus } from '@/lib/constants'

/** Commande telle que le serveur l'a enregistrée. */
export interface SaleReceipt { id: string; order_number: number; status: OrderStatus; total: number; created_at: string }

const TIMEOUT_MS = 20_000

/** Appelle une fonction de vente de la base. Renvoyer le même appel est sans danger : il n'est compté qu'une fois. */
export async function callSale(supabase: SupabaseClient, name: string, args: Record<string, unknown>) {
    const { data, error } = await supabase.rpc(name, args).abortSignal(AbortSignal.timeout(TIMEOUT_MS))
    if (error) throw error
    return data as SaleReceipt
}

/**
 * Vrai si l'on ignore ce que le serveur a fait : pas de réponse, ou base coupée en cours de route.
 * Un refus de PostgreSQL ou de PostgREST porte toujours un autre code, et rien n'est alors enregistré.
 */
export function isUncertain(error: unknown) {
    const code = (error as { code?: string } | null)?.code
    return !code || /^(08|57P|PGRST00)/.test(code)
}

/**
 * Vrai si la fonction de vente elle-même a refusé : elle a cherché l'opération et ne l'a pas enregistrée.
 * Un autre refus, comme une session expirée, ne dit rien d'un premier envoi resté sans réponse.
 */
export function isSaleRefusal(error: unknown) {
    return (error as { code?: string } | null)?.code === 'P0001'
}

/** Refus prévus par les fonctions de vente (supabase/migrations). */
const REFUSALS: Record<string, string> = {
    NOT_ALLOWED: 'Votre compte n’est pas autorisé à faire cette opération.',
    PRICE_CHANGED: 'Vente non enregistrée : un prix a changé',
    PRODUCT_UNAVAILABLE: 'Vente non enregistrée : un produit n’est plus disponible',
    TABLE_NOT_FOUND: 'Cette table n’existe plus. Choisissez-en une autre.',
    PAYMENT_METHOD_DISABLED: 'Ce mode de paiement n’est plus accepté.',
    INSUFFICIENT_AMOUNT: 'Montant reçu insuffisant.',
    ORDER_ALREADY_PAID: 'Cette commande est déjà payée.',
    ORDER_CANCELLED: 'Cette commande a été annulée.',
    ORDER_NOT_FOUND: 'Commande introuvable.',
    OPERATION_MISMATCH: 'Une vente différente est déjà enregistrée. Vérifiez dans Commandes le numéro',
}

export function saleErrorMessage(error: unknown) {
    const { code = '', message = '', details } = error as { code?: string; message?: string; details?: string | null }
    if (REFUSALS[message]) return details ? `${REFUSALS[message]} (${details}).` : REFUSALS[message]
    if (code === '42501' || code.startsWith('PGRST3')) return 'Session expirée. Reconnectez-vous pour continuer.'
    return `Opération refusée : ${message || 'erreur inconnue'}`
}
