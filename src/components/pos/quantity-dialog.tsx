'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { AmountField } from './amount-field'

const MAX_QUANTITY = 999

/** Quantité d'un article : un appui dessus ouvre le pavé, plus rapide que douze appuis sur « + ». */
export function QuantityButton({ name, quantity, onChange }: { name: string; quantity: number; onChange: (quantity: number) => void }) {
    const [open, setOpen] = useState(false)
    return (
        <>
            <Button variant="ghost" className="h-11 min-w-11 px-1 text-base font-semibold" aria-label={`Quantité de ${name} : ${quantity}`} onClick={() => setOpen(true)}>{quantity}</Button>
            <Dialog open={open} onOpenChange={setOpen}>
                <DialogContent className="max-h-[calc(100dvh-1rem)] overflow-y-auto">
                    <DialogHeader><DialogTitle className="pr-8 leading-snug">{name}</DialogTitle></DialogHeader>
                    <QuantityForm quantity={quantity} onChange={(next) => { onChange(next); setOpen(false) }} />
                </DialogContent>
            </Dialog>
        </>
    )
}

function QuantityForm({ quantity, onChange }: { quantity: number; onChange: (quantity: number) => void }) {
    const [value, setValue] = useState('')
    const entered = Number(value)
    const valid = Number.isInteger(entered) && entered >= 1 && entered <= MAX_QUANTITY
    return (
        <>
            <AmountField label="Quantité" value={value} onChange={setValue} min={1} max={MAX_QUANTITY} placeholder={String(quantity)} autoFocus />
            <DialogFooter>
                <Button className="h-12 font-semibold sm:flex-1" disabled={!valid} onClick={() => onChange(entered)}>Valider</Button>
            </DialogFooter>
        </>
    )
}
