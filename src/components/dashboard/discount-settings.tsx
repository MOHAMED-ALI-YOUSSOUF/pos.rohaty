'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { createClient } from '@/lib/supabase/client'

/** Plafond des remises accordées par les caissiers. */
export function DiscountSettings({ restaurantId, initialLimit, canEdit }: { restaurantId: string; initialLimit: number; canEdit: boolean }) {
    const [limit, setLimit] = useState(String(initialLimit))
    const [loading, setLoading] = useState(false)
    const value = Number(limit)
    const valid = limit.trim() !== '' && Number.isInteger(value) && value >= 0 && value <= 100

    const save = async () => {
        setLoading(true)
        const { error } = await createClient().from('restaurants').update({ cashier_discount_limit: value }).eq('id', restaurantId)
        setLoading(false)
        if (error) return toast.error(error.message)
        toast.success('Plafond des remises enregistré')
    }

    return <Card>
        <CardHeader><CardTitle className="text-base">Remises</CardTitle><CardDescription>Le gérant n’a pas de plafond. Un serveur ne peut pas accorder de remise.</CardDescription></CardHeader>
        <CardContent className="space-y-4">
            <div className="space-y-2">
                <Label htmlFor="cashier-discount-limit">Remise maximale d’un caissier (%)</Label>
                <Input id="cashier-discount-limit" type="number" min={0} max={100} step={1} value={limit} onChange={(event) => setLimit(event.target.value)} disabled={!canEdit || loading} aria-invalid={!valid} className="max-w-32" />
                <p className="text-xs text-muted-foreground">{valid ? value === 0 ? 'Les caissiers ne peuvent pas accorder de remise.' : `Jusqu’à ${value} % du sous-total de chaque commande.` : 'Entrez un nombre entier entre 0 et 100.'}</p>
            </div>
            {canEdit && <Button type="button" onClick={save} disabled={!valid || loading}>{loading ? 'Enregistrement...' : 'Enregistrer le plafond'}</Button>}
        </CardContent>
    </Card>
}
