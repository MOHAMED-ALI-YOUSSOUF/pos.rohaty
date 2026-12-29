'use client'

import { useState } from 'react'
import { Maximize, MonitorUp } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { openCustomerDisplay, requestDisplayFullscreen } from '@/lib/customer-display/window'
import type { OpenResult } from '@/lib/customer-display/window'

const MESSAGES: Record<OpenResult, string> = {
    placed: 'Écran client ouvert sur le second écran.',
    manual: 'Fenêtre ouverte. Faites-la glisser vers l’écran du client, puis passez-la en plein écran.',
    blocked: 'Le navigateur a bloqué la fenêtre. Autorisez les fenêtres pop-up pour ce site dans la barre d’adresse, puis réessayez.',
}

export function CustomerDisplayDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
    const [result, setResult] = useState<OpenResult | null>(null)
    const opened = result === 'placed' || result === 'manual'

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-md">
                <DialogHeader>
                    <DialogTitle>Écran client</DialogTitle>
                    <DialogDescription>
                        Montre au client sa commande et le total sur un second écran. Facultatif : la caisse fonctionne entièrement sans lui.
                    </DialogDescription>
                </DialogHeader>

                <div className="space-y-3">
                    <Button className="h-12 w-full" onClick={async () => setResult(await openCustomerDisplay())}>
                        <MonitorUp className="mr-2 h-4 w-4" /> {opened ? 'Rouvrir l’écran client' : 'Ouvrir l’écran client'}
                    </Button>
                    {opened && (
                        <Button variant="outline" className="h-12 w-full" onClick={() => { if (!requestDisplayFullscreen()) setResult(null) }}>
                            <Maximize className="mr-2 h-4 w-4" /> Mettre en plein écran
                        </Button>
                    )}
                    {result && <p role="status" className="text-sm">{MESSAGES[result]}</p>}
                    {opened && (
                        <p className="text-sm text-muted-foreground">
                            Si le plein écran ne s’active pas, utilisez le bouton « Plein écran » de la fenêtre client ou la touche F11.
                        </p>
                    )}
                </div>
            </DialogContent>
        </Dialog>
    )
}
