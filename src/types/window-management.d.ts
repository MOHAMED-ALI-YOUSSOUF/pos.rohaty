/** Window Management API (Chrome et Edge), absente des types TypeScript du DOM. */
interface ScreenDetailed extends Screen { readonly availLeft: number; readonly availTop: number }
interface ScreenDetails { readonly screens: ScreenDetailed[]; readonly currentScreen: ScreenDetailed }

interface Screen { readonly isExtended?: boolean }
interface Window { getScreenDetails?: () => Promise<ScreenDetails> }
/** Capability Delegation : la caisse transmet son clic à l'écran client. */
interface WindowPostMessageOptions { delegate?: string }
