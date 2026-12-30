import { TriangleAlert } from 'lucide-react'
import { LocalTime } from '@/components/local-time'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { formatPrice } from '@/lib/formatters'
import { createClient } from '@/lib/supabase/server'
import { describeIssue } from '@/lib/sync-issues'
import type { SyncIssue } from '@/lib/sync-issues'
import { ReviewButton } from './review-button'

interface ReviewedSale {
    id: string
    offline_number: string | null
    method: string | null
    received_amount: number | null
    sold_at: string
    issues: SyncIssue[]
    orders: { order_number: number; offline_number: string | null } | null
    /** Le vendeur. */
    profiles: { full_name: string | null } | null
}

/** Ventes faites hors connexion que le serveur a signalées. Rien ne s'affiche s'il n'y en a pas. */
export async function SalesToReview({ restaurantId, currency }: { restaurantId: string; currency: string }) {
    const supabase = await createClient()
    const { data, error } = await supabase
        .from('sync_operations')
        .select('id, offline_number, method, received_amount, sold_at, issues, orders(order_number, offline_number), profiles!seller_id(full_name)')
        .eq('restaurant_id', restaurantId)
        .eq('needs_review', true)
        .order('synced_at', { ascending: false })
        .limit(50)
    // Une lecture ratée ne doit pas masquer le reste de la page.
    if (error) console.error('Ventes à vérifier indisponibles', error)
    const sales = (data ?? []) as unknown as ReviewedSale[]
    if (sales.length === 0) return null

    return (
        <Card className="mb-6 border-amber-300 bg-amber-50 text-amber-950">
            <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                    <TriangleAlert className="h-5 w-5" />
                    À vérifier : {sales.length} {sales.length > 1 ? 'ventes hors connexion' : 'vente hors connexion'}
                </CardTitle>
            </CardHeader>
            <CardContent>
                <ul className="divide-y divide-amber-300">
                    {sales.map(({ id, method, received_amount, sold_at, issues, orders, profiles }) => (
                        <li key={id} className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between">
                            <div className="min-w-0 text-sm">
                                <p className="font-semibold">
                                    Commande #{orders?.order_number}
                                    {orders?.offline_number && <span className="font-normal"> (ticket {orders.offline_number})</span>}
                                </p>
                                <p>
                                    <LocalTime value={sold_at} />
                                    {profiles?.full_name && `, ${profiles.full_name}`}
                                </p>
                                {issues.map((issue) => (
                                    <p key={issue.code} className="mt-1">{describeIssue(issue, formatPrice(Number(received_amount ?? 0), currency), method)}</p>
                                ))}
                            </div>
                            <ReviewButton operationId={id} />
                        </li>
                    ))}
                </ul>
            </CardContent>
        </Card>
    )
}
