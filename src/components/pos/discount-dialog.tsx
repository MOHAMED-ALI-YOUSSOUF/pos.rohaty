'use client'

import { useState } from 'react'
import { Percent } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { discountAmount, share } from '@/lib/discount'
import type { Discount } from '@/lib/discount'
import { formatPrice } from '@/lib/formatters'
import { AmountField, ChoiceButton } from './amount-field'

const QUICK_PERCENTS = [5, 10, 20, 50, 100]

interface DiscountProps {
    subtotal: number
    currency: string
    /** Remise en cours, en montant. */
    amount: number
    /** Plafond de ce compte, en %. 0 : la remise s'affiche mais ne se change pas. */
    limit: number
    /** `null` : sans remise. */
    onChange: (discount: Discount | null) => void
}

/** Ligne « Remise » d'une commande : un appui ouvre la saisie. Absente s'il n'y a ni remise ni droit d'en faire. */
export function DiscountRow({ disabled, ...props }: DiscountProps & { disabled?: boolean }) {
    const [open, setOpen] = useState(false)
    const { subtotal, currency, amount, limit, onChange } = props
    if (limit === 0 && amount === 0) return null

    return (
        <div className="space-y-2">
            {amount > 0 && <div className="flex justify-between text-sm text-muted-foreground"><span>Sous-total</span><span>{formatPrice(subtotal, currency)}</span></div>}
            <Button variant="outline" className="h-11 w-full justify-between" disabled={disabled || limit === 0} onClick={() => setOpen(true)}>
                <span className="flex items-center gap-2"><Percent />Remise</span>
                <span className={amount > 0 ? 'font-semibold' : 'text-muted-foreground'}>{amount > 0 ? `−${formatPrice(amount, currency)}` : 'Ajouter'}</span>
            </Button>
            <Dialog open={open} onOpenChange={setOpen}>
                <DialogContent className="max-h-[calc(100dvh-1rem)] overflow-y-auto">
                    <DialogHeader><DialogTitle>Remise</DialogTitle></DialogHeader>
                    <DiscountForm {...props} onChange={(discount) => { onChange(discount); setOpen(false) }} />
                </DialogContent>
            </Dialog>
        </div>
    )
}

function DiscountForm({ subtotal, currency, amount, limit, onChange }: DiscountProps) {
    const [kind, setKind] = useState<Discount['kind']>('percent')
    const [value, setValue] = useState('')
    const isPercent = kind === 'percent'
    const entered = parseFloat(value) || 0
    const max = isPercent ? limit : share(subtotal, limit)
    const tooHigh = entered > max
    const discount: Discount = { kind, value: entered, limit }
    const preview = tooHigh ? 0 : discountAmount(discount, subtotal)
    const change = (next: Discount['kind']) => { setKind(next); setValue('') }

    return (
        <>
            <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                    <ChoiceButton selected={isPercent} onClick={() => change('percent')}>Pourcentage</ChoiceButton>
                    <ChoiceButton selected={!isPercent} onClick={() => change('amount')}>Montant</ChoiceButton>
                </div>
                <AmountField
                    label={isPercent ? 'Remise en %' : `Remise en ${currency}`} value={value} onChange={setValue} min={0} max={max} autoFocus aria-invalid={tooHigh}
                    suggestions={isPercent ? QUICK_PERCENTS.filter((percent) => percent <= limit).map((percent) => ({ label: `${percent} %`, value: String(percent) })) : []}
                />
                {tooHigh
                    ? <p role="alert" className="text-sm font-medium text-destructive">Maximum : {isPercent ? `${max} %` : formatPrice(max, currency)}</p>
                    : <div className="flex justify-between text-sm"><span>Nouveau total</span><span className="font-bold">{formatPrice(subtotal - preview, currency)}</span></div>}
            </div>
            <DialogFooter>
                {amount > 0 && <Button variant="outline" className="h-12" onClick={() => onChange(null)}>Retirer la remise</Button>}
                <Button className="h-12 font-semibold sm:flex-1" disabled={preview === 0} onClick={() => onChange(discount)}>Appliquer</Button>
            </DialogFooter>
        </>
    )
}
