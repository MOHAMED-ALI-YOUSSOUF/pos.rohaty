'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { createClient } from '@/lib/supabase/client'

export function ReviewButton({ operationId }: { operationId: string }) {
    const [saving, setSaving] = useState(false)
    const router = useRouter()

    const review = async () => {
        setSaving(true)
        const { error } = await createClient().rpc('review_sync_operation', { p_operation_id: operationId })
        setSaving(false)
        if (error) {
            console.error(error)
            toast.error('Vérification non enregistrée. Réessayez.')
            return
        }
        router.refresh()
    }

    return (
        <Button variant="outline" className="shrink-0 bg-white" disabled={saving} onClick={review}>
            Marquer comme vérifiée
        </Button>
    )
}
