'use client'

import { useEffect, useState } from 'react'
import { Download, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { registerServiceWorker } from '@/lib/pwa/register'

/** Chrome, Edge et Android uniquement ; absent des types TypeScript du DOM. */
interface BeforeInstallPromptEvent extends Event { prompt: () => Promise<void> }

/**
 * Boutons « Installer » et « Mettre à jour », visibles seulement quand ils
 * servent. `canUpdate` est faux pendant une vente : la page va se recharger.
 */
export function PwaActions({ canUpdate }: { canUpdate: boolean }) {
    const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null)
    const [updateReady, setUpdateReady] = useState(false)

    useEffect(() => registerServiceWorker(() => setUpdateReady(true)), [])

    useEffect(() => {
        const onPrompt = (event: Event) => {
            event.preventDefault()
            setInstallPrompt(event as BeforeInstallPromptEvent)
        }
        const onInstalled = () => setInstallPrompt(null)
        window.addEventListener('beforeinstallprompt', onPrompt)
        window.addEventListener('appinstalled', onInstalled)
        return () => {
            window.removeEventListener('beforeinstallprompt', onPrompt)
            window.removeEventListener('appinstalled', onInstalled)
        }
    }, [])

    const showUpdate = updateReady && canUpdate

    const install = async () => {
        await installPrompt?.prompt()
        setInstallPrompt(null) // utilisable une seule fois ; le navigateur le renverra au besoin
    }

    return (
        <>
            {showUpdate && (
                <Button size="touch" onClick={() => window.location.reload()} title="Une nouvelle version est prête">
                    <RefreshCw className="h-4 w-4 sm:mr-1" /><span className="hidden sm:inline">Mettre à jour</span>
                </Button>
            )}
            {installPrompt && !showUpdate && (
                <Button variant="outline" size="touch" onClick={install} title="Installer Rohaty POS sur cet appareil">
                    <Download className="h-4 w-4 sm:mr-1" /><span className="hidden sm:inline">Installer</span>
                </Button>
            )}
        </>
    )
}
