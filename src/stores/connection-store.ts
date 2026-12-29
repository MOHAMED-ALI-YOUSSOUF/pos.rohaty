import { create } from 'zustand'

const CHECK_MS = 20_000
const RETRY_MS = 5_000
const TIMEOUT_MS = 6_000

/**
 * Interroge Supabase par le même chemin que les ventes, sans rien télécharger.
 * `navigator.onLine` ne suffit pas : il reste vrai quand le Wi-Fi n'a plus Internet.
 */
export async function supabaseAnswers() {
    try {
        const { status } = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/restaurants?select=id&limit=1`, {
            method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS),
            headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY! },
        })
        return status < 500
    } catch {
        return false
    }
}

interface ConnectionStore {
    online: boolean
    /** Vérifie tout de suite, par exemple après un envoi raté. */
    check: () => Promise<void>
}

export const useConnectionStore = create<ConnectionStore>((set, get) => {
    let running: Promise<void> | null = null

    const run = async () => {
        let answered = await supabaseAnswers()
        // Un seul essai raté peut n'être qu'une lenteur : confirmer avant de bloquer les ventes.
        if (!answered && get().online) answered = await supabaseAnswers()
        set({ online: answered })
        running = null
    }
    return { online: true, check: () => (running ??= run()) }
})

/** Surveille la connexion tant que la caisse est ouverte. Renvoie la fonction d'arrêt. */
export function watchConnection() {
    let timer: ReturnType<typeof setTimeout>
    let stopped = false

    const check = async () => {
        clearTimeout(timer)
        await useConnectionStore.getState().check()
        clearTimeout(timer)
        if (!stopped) timer = setTimeout(check, useConnectionStore.getState().online ? CHECK_MS : RETRY_MS)
    }
    // Réseau local coupé : c'est certain, inutile d'attendre un essai.
    const onOffline = () => { useConnectionStore.setState({ online: false }); void check() }
    const onVisible = () => { if (document.visibilityState === 'visible') void check() }

    window.addEventListener('offline', onOffline)
    window.addEventListener('online', check)
    document.addEventListener('visibilitychange', onVisible)
    void check()

    return () => {
        stopped = true
        clearTimeout(timer)
        window.removeEventListener('offline', onOffline)
        window.removeEventListener('online', check)
        document.removeEventListener('visibilitychange', onVisible)
    }
}
