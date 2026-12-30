import { PAYMENT_METHOD } from '@/lib/constants'
import type { PaymentMethod } from '@/lib/constants'
import { formatPrice } from '@/lib/formatters'
import { suggestCash } from '@/lib/numeric-pad'
import { AmountField } from './amount-field'
import { OfflinePaymentHint } from './connection-status'

/** Ce que le client donne : les espèces comptées et la monnaie à rendre, ou un paiement à constater. */
export function PaymentReceived({ method, total, currency, online, value, onChange }: {
    method: PaymentMethod; total: number; currency: string; online: boolean; value: string; onChange: (value: string) => void
}) {
    if (method !== PAYMENT_METHOD.CASH) {
        return (
            <div className="flex flex-col justify-center gap-3 rounded-lg border p-4 text-sm">
                <p>Vérifiez que le client a bien payé {formatPrice(total, currency)} avant de confirmer.</p>
                {!online && <OfflinePaymentHint />}
            </div>
        )
    }

    const change = Math.max(0, (parseFloat(value) || 0) - total)
    return (
        <div className="space-y-3">
            <AmountField
                label="Montant reçu" value={value} onChange={onChange} min={total} placeholder={String(total)}
                suggestions={suggestCash(total, currency).map((amount) => ({ label: amount === total ? 'Exact' : formatPrice(amount, '').trim(), value: String(amount) }))}
            />
            <div className="flex items-baseline justify-between">
                <span className="text-sm text-muted-foreground">Rendu</span>
                <span className="text-lg font-bold">{formatPrice(change, currency)}</span>
            </div>
        </div>
    )
}
