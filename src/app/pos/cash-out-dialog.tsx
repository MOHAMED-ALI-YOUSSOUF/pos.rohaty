'use client'

import { useRef, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { toast } from 'sonner'
import { formatPrice } from '@/lib/formatters'
import { AmountField } from '@/components/pos/amount-field'
import { openCashDrawer } from '@/lib/printing/qz'
import { isUncertain, saleErrorMessage } from '@/lib/services/sale-rpc'

/** Code PostgreSQL : cet identifiant est déjà enregistré. */
const ALREADY_RECORDED = '23505'

export function CashOutDialog({
  open,
  onOpenChange,
  restaurantId,
  profileId,
  currency,
  drawerPrinter,
  online,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  restaurantId: string
  profileId: string
  currency: string
  /** Imprimante reliée au tiroir-caisse, s'il y en a un. */
  drawerPrinter: string | null
  online: boolean
}) {
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [note, setNote] = useState('')
  const [loading, setLoading] = useState(false)
  /** Dernière sortie envoyée : la renvoyer à l'identique garde son identifiant, donc pas de doublon. */
  const lastSent = useRef({ id: '', content: '' })

  const reset = () => {
    lastSent.current = { id: '', content: '' }
    setAmount('')
    setReason('')
    setNote('')
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const value = parseFloat(amount)
    if (!value || value <= 0) {
      toast.error('Montant invalide')
      return
    }
    if (!reason.trim()) {
      toast.error('Motif obligatoire')
      return
    }

    const content = JSON.stringify([value, reason.trim(), note.trim()])
    if (lastSent.current.content !== content) lastSent.current = { id: crypto.randomUUID(), content }

    setLoading(true)
    const supabase = createClient()
    const { error } = await supabase.from('cash_movements').insert({
      id: lastSent.current.id,
      restaurant_id: restaurantId,
      type: 'CASH_OUT',
      amount: value,
      reason: reason.trim(),
      note: note.trim() || null,
      created_by: profileId,
    })

    if (error && error.code !== ALREADY_RECORDED) {
      toast.error(isUncertain(error)
        ? 'Réponse du serveur non reçue. Validez de nouveau : la sortie ne sera comptée qu’une fois.'
        : saleErrorMessage(error))
      setLoading(false)
      return
    }

    toast.success(
      `Sortie de ${formatPrice(value, currency)} enregistrée`
    )
    if (drawerPrinter) {
      openCashDrawer(drawerPrinter).catch((error: unknown) => {
        console.error(error)
        toast.warning('Le tiroir-caisse ne s’est pas ouvert.', { description: error instanceof Error ? error.message : undefined, duration: 10_000 })
      })
    }
    reset()
    setLoading(false)
    onOpenChange(false)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) reset()
        onOpenChange(v)
      }}
    >
      <DialogContent className="max-h-[calc(100dvh-1rem)] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Sortie de caisse</DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <AmountField label={`Montant (${currency}) *`} value={amount} onChange={setAmount} min={1} step={1} placeholder="Ex: 2000" required autoFocus />

            <div className="space-y-4">
              <div className="space-y-2">
                <Label>Motif *</Label>
                <Input
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Ex: Achat pain, gaz, courses…"
                  required
                />
              </div>

              <div className="space-y-2">
                <Label>Note (optionnel)</Label>
                <Textarea
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  rows={2}
                  placeholder="Détail…"
                />
              </div>
            </div>
          </div>

          {!online && <p role="alert" className="text-sm text-destructive">Hors connexion : la sortie pourra être enregistrée au retour d’Internet.</p>}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              className="h-12"
              onClick={() => onOpenChange(false)}
              disabled={loading}
            >
              Annuler
            </Button>
            <Button type="submit" className="h-12 font-semibold" disabled={!online || loading}>
              {loading ? 'Enregistrement...' : 'Retirer de la caisse'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
