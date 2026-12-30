import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { PAYMENT_METHOD, PAYMENT_METHOD_LABEL } from '@/lib/constants'
import { formatPrice } from '@/lib/formatters'
import type { OfflineSale } from '@/lib/offline/db'
import { useOfflineSalesStore } from '@/stores/offline-sales-store'

/** Ventes gardées sur cet appareil, tant que le serveur ne les a pas confirmées. */
export function WaitingSales({ currency, canCash, printing, onPrint }: { currency: string; canCash: boolean; printing: boolean; onPrint: (sale: OfflineSale) => void }) {
    const sales = useOfflineSalesStore((state) => state.sales)
    if (sales.length === 0) return null

    return (
        <section aria-label="Ventes à envoyer">
            <p className="text-xs font-semibold mb-2">À envoyer ({sales.length})</p>
            <ul className="space-y-2">
                {sales.map((sale) => (
                    <li key={sale.id} className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-950">
                        <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                                <p className="font-bold text-sm">{sale.label}</p>
                                <p className="text-xs">
                                    {sale.tableLabel}
                                    {' · '}
                                    {new Date(sale.soldAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
                                    {' · '}
                                    {formatPrice(sale.total, currency)}
                                </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                                <Badge variant="outline">{sale.received === null ? 'Cuisine' : PAYMENT_METHOD_LABEL[sale.method ?? PAYMENT_METHOD.CASH]}</Badge>
                                <Button size="touch" variant="outline" disabled={printing} onClick={() => onPrint(sale)}>
                                    Ticket
                                </Button>
                            </div>
                        </div>
                        {!canCash && sale.received !== null ? (
                            <p className="mt-1 text-xs">Un caissier ou le gérant doit se connecter pour l’envoyer.</p>
                        ) : sale.lastError && (
                            <p className="mt-1 text-xs">{sale.lastError}</p>
                        )}
                    </li>
                ))}
            </ul>
        </section>
    )
}
