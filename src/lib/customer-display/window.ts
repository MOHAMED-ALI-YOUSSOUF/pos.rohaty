const DISPLAY_URL = '/pos/customer-display'
const WINDOW_NAME = 'rohaty-customer-display'
export const FULLSCREEN_MESSAGE = 'rohaty-display-fullscreen'

/** `placed` : envoyée sur le second écran ; `manual` : à déplacer à la main ; `blocked` : refusée. */
export type OpenResult = 'placed' | 'manual' | 'blocked'

let displayWindow: Window | null = null

/** Second écran, si le navigateur sait l'indiquer et que le vendeur l'autorise. */
async function findSecondScreen() {
    if (!window.screen.isExtended || !window.getScreenDetails) return null
    try {
        const { screens, currentScreen } = await window.getScreenDetails()
        return screens.find((screen) => screen !== currentScreen) ?? null
    } catch {
        return null
    }
}

/** À appeler depuis un clic. Le nom de fenêtre évite d'ouvrir deux écrans clients. */
export async function openCustomerDisplay(): Promise<OpenResult> {
    const screen = await findSecondScreen()
    const position = screen
        ? `left=${screen.availLeft},top=${screen.availTop},width=${screen.availWidth},height=${screen.availHeight}`
        : 'width=1024,height=640'

    displayWindow = window.open(DISPLAY_URL, WINDOW_NAME, `popup,${position}`)
    if (!displayWindow) return 'blocked'
    return screen ? 'placed' : 'manual'
}

/** Demande le plein écran sans toucher l'écran client. Faux si la fenêtre n'est plus ouverte. */
export function requestDisplayFullscreen() {
    if (!displayWindow || displayWindow.closed) return false
    displayWindow.postMessage(FULLSCREEN_MESSAGE, { targetOrigin: window.location.origin, delegate: 'fullscreen' })
    return true
}
