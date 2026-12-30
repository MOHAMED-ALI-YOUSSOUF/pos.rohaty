const UPDATE_CHECK_MS = 60 * 60 * 1000

/**
 * Installe le Service Worker et prévient quand une nouvelle version est prête.
 * La caisse fonctionne sans lui. Désactivé en développement, où il servirait
 * des fichiers périmés.
 */
export function registerServiceWorker(onUpdateReady: () => void) {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return

    let registration: ServiceWorkerRegistration | undefined
    const announceVersion = () => registration?.waiting?.postMessage({ type: 'page-version', version: process.env.APP_VERSION })
    const watchInstall = () => registration?.installing?.addEventListener('statechange', announceVersion)
    const onMessage = ({ data }: MessageEvent) => { if (data?.type === 'update-available') onUpdateReady() }

    navigator.serviceWorker.addEventListener('message', onMessage)
    navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then((result) => {
        registration = result
        registration.addEventListener('updatefound', watchInstall)
        watchInstall()
        announceVersion()
    }).catch((error: unknown) => console.error('Service Worker non installé', error))

    // Une caisse peut rester ouverte des jours sans être rechargée.
    const timer = setInterval(() => { registration?.update().catch(() => {}) }, UPDATE_CHECK_MS)

    return () => {
        clearInterval(timer)
        registration?.removeEventListener('updatefound', watchInstall)
        navigator.serviceWorker.removeEventListener('message', onMessage)
    }
}
