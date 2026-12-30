'use client'

import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'

// L'adresse demandée au départ (/pos, /dashboard…) est restée dans la barre : la recharger suffit.
export function RetryButton() {
    return (
        <Button className="h-12 px-6" onClick={() => window.location.reload()}>
            <RefreshCw className="mr-2 h-4 w-4" /> Réessayer
        </Button>
    )
}
