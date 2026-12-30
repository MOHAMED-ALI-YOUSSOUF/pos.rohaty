'use client'

import { useState } from 'react'
import { CreditCard } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { PAYMENT_METHOD, PAYMENT_METHODS } from '@/lib/constants'
import type { PaymentMethod } from '@/lib/constants'
import { formatPrice } from '@/lib/formatters'
import { ChoiceButton } from './amount-field'
import { PaymentReceived } from './payment-received'

interface PaymentProps {
    amounts: { subtotal: number; discount: number; total: number }
    currency: string
    enabledMethods: PaymentMethod[]
    online: boolean
    submitting: boolean
    /** `received` : espèces données par le client, `null` pour un autre mode. */
    onConfirm: (method: PaymentMethod, received: number | null) => void
    onCancel: () => void
}

/** Encaissement d'une nouvelle vente. */
export function PaymentDialog({ open, onOpenChange, ...props }: { open: boolean; onOpenChange: (open: boolean) => void } & Omit<PaymentProps, 'onCancel'>) {
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-h-[calc(100dvh-1rem)] overflow-y-auto sm:max-w-2xl">
                <DialogHeader><DialogTitle>Encaissement</DialogTitle></DialogHeader>
                {/* Monté à chaque ouverture : rien ne reste du client précédent. */}
                <Payment {...props} onCancel={() => onOpenChange(false)} />
            </DialogContent>
        </Dialog>
    )
}

function Payment({ amounts: { subtotal, discount, total }, currency, enabledMethods, online, submitting, onConfirm, onCancel }: PaymentProps) {
    const methods = PAYMENT_METHODS.filter(({ id }) => enabledMethods.includes(id))
    const [method, setMethod] = useState<PaymentMethod>(methods[0]?.id ?? PAYMENT_METHOD.CASH)
    const [received, setReceived] = useState('')
    const isCash = method === PAYMENT_METHOD.CASH
    const receivedAmount = parseFloat(received) || 0
    // Une commande offerte se paie avec 0 ; un panier sans prix, lui, est une erreur.
    const canPay = subtotal > 0 && (!isCash || receivedAmount >= total)

    return (
        <>
            <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-4">
                    <div className="rounded-lg bg-muted p-4 text-center">
                        <p className="text-sm text-muted-foreground">Total à payer</p>
                        <p className="text-2xl font-bold text-primary">{formatPrice(total, currency)}</p>
                        {discount > 0 && <p className="text-sm text-muted-foreground">{formatPrice(subtotal, currency)} moins {formatPrice(discount, currency)} de remise</p>}
                    </div>
                    <div>
                        <Label className="mb-2 block">Mode de paiement</Label>
                        <div className="grid grid-cols-3 gap-2">
                            {methods.map(({ id, label }) => <ChoiceButton key={id} className="h-12" selected={method === id} onClick={() => setMethod(id)}>{label}</ChoiceButton>)}
                        </div>
                    </div>
                </div>
                <PaymentReceived method={method} total={total} currency={currency} online={online} value={received} onChange={setReceived} />
            </div>
            <DialogFooter>
                <Button variant="outline" className="h-12" disabled={submitting} onClick={onCancel}>Annuler</Button>
                <Button className="h-12 font-semibold sm:flex-1" disabled={!canPay || submitting} onClick={() => onConfirm(method, isCash ? receivedAmount : null)}>
                    <CreditCard className="mr-2 h-4 w-4" />
                    {submitting ? 'Encaissement...' : 'Confirmer l’encaissement'}
                </Button>
            </DialogFooter>
        </>
    )
}
