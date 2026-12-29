import type { Metadata } from 'next'
import { WifiOff } from 'lucide-react'
import { OfflineApp } from './offline-app'
import { RetryButton } from './retry-button'

export const metadata: Metadata = { title: 'Rohaty POS' }

/**
 * Seule page que le Service Worker conserve, servie à la place de toute page
 * injoignable. Elle est statique : les données viennent de la base locale.
 */
export default function OfflinePage() {
    return (
        <OfflineApp>
            <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-muted/30 p-6 text-center">
                <WifiOff className="h-12 w-12 text-primary" />
                <h1 className="text-2xl font-bold">Pas de connexion Internet</h1>
                <p className="max-w-md text-muted-foreground">
                    Rohaty POS ne peut pas ouvrir cette page pour le moment. Les ventes déjà enregistrées sont conservées.
                    La page reviendra seule dès le retour de la connexion.
                </p>
                <RetryButton />
            </main>
        </OfflineApp>
    )
}
