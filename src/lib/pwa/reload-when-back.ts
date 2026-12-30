import { supabaseAnswers } from '@/stores/connection-store'

const CHECK_MS = 5000

async function siteAnswers() {
    try {
        return (await fetch('/manifest.webmanifest', { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(CHECK_MS) })).ok
    } catch {
        return false
    }
}

/**
 * Remplace la page hors ligne par la vraie dès le retour d'Internet. Renvoie la fonction d'arrêt.
 * Le site et Supabase doivent répondre : sans Supabase, /pos renverrait à la connexion.
 */
export function reloadWhenBack() {
    let stopped = false
    const timer = setInterval(async () => {
        if (await siteAnswers() && await supabaseAnswers() && !stopped) window.location.reload()
    }, CHECK_MS)
    return () => {
        stopped = true
        clearInterval(timer)
    }
}
