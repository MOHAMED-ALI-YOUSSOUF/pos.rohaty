import { CloudUpload, Store, WifiOff } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { sendNow } from '@/lib/offline/sync'
import { cn } from '@/lib/utils'
import { useOfflineSalesStore } from '@/stores/offline-sales-store'

/** Pastille posée sur le logo de la caisse : visible à toutes les tailles d'écran. */
export function ConnectionDot({ online }: { online: boolean }) {
    return (
        <span
            title={online ? 'En ligne' : 'Hors connexion'}
            className={cn('absolute -right-1 -bottom-1 h-3.5 w-3.5 rounded-full border-2 border-background', online ? 'bg-emerald-500' : 'bg-amber-500')}
        />
    )
}

function Line({ icon: Icon, children }: { icon: LucideIcon; children: React.ReactNode }) {
    return (
        <div className="flex items-center gap-2 border-b border-amber-300 bg-amber-100 px-3 py-2 text-sm text-amber-950 sm:px-4">
            <Icon className="h-4 w-4 shrink-0" />
            {children}
        </div>
    )
}

/** Le vendeur est seul à constater un paiement électronique : la caisse ne le vérifie pas. */
export function OfflinePaymentHint() {
    return <p role="alert" className="text-sm text-amber-800">Hors connexion : assurez-vous que le client a bien reçu la confirmation de son paiement.</p>
}

/** Dit ce qui reste possible sans serveur, et ce qui attend encore d'y être enregistré. */
export function OfflineBanner({ online }: { online: boolean }) {
    const { sales, otherRestaurant, sending } = useOfflineSalesStore()
    const waiting = `${sales.length} ${sales.length > 1 ? 'ventes' : 'vente'}`
    const error = sales.find(({ lastError }) => lastError)?.lastError

    return (
        <div role="status">
            {!online && (
                <Line icon={WifiOff}>
                    <p>
                        <strong>Hors connexion.</strong> Vous pouvez continuer à vendre.{' '}
                        {sales.length > 0 ? `${waiting} à envoyer au retour d’Internet.` : 'Les ventes seront gardées ici, puis envoyées au retour d’Internet.'}
                    </p>
                </Line>
            )}
            {online && sales.length > 0 && (
                <Line icon={CloudUpload}>
                    <p className="flex-1">
                        <strong>{waiting} hors connexion à envoyer.</strong>{' '}
                        {sending ? 'Envoi en cours…' : error ? `${error} Un nouvel essai se fera tout seul.` : 'Détail dans « Commandes ».'}
                    </p>
                    <Button size="touch" variant="outline" disabled={sending} onClick={sendNow}>Envoyer</Button>
                </Line>
            )}
            {otherRestaurant && (
                <Line icon={Store}>
                    <p>Des ventes d’un autre restaurant attendent sur cet appareil. Elles partiront quand l’un de ses comptes s’y connectera.</p>
                </Line>
            )}
        </div>
    )
}
