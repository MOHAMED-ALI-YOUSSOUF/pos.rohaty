import { WifiOff } from 'lucide-react'
import { cn } from '@/lib/utils'

/** Pastille posée sur le logo de la caisse : visible à toutes les tailles d'écran. */
export function ConnectionDot({ online }: { online: boolean }) {
    return (
        <span
            title={online ? 'En ligne' : 'Hors connexion'}
            className={cn('absolute -right-1 -bottom-1 h-3.5 w-3.5 rounded-full border-2 border-background', online ? 'bg-emerald-500' : 'bg-amber-500')}
        />
    )
}

/** Dit ce qui reste possible sans serveur, et ce qui ne l'est plus. */
export function OfflineBanner({ online }: { online: boolean }) {
    return (
        <div role="status">
            {!online && (
                <p className="flex items-center gap-2 border-b border-amber-300 bg-amber-100 px-3 py-2 text-sm text-amber-950 sm:px-4">
                    <WifiOff className="h-4 w-4 shrink-0" />
                    <span>
                        <strong>Hors connexion.</strong> Préparez la commande, elle reste sur cet appareil. Cuisine et encaissement reviendront avec Internet.
                    </span>
                </p>
            )}
        </div>
    )
}
