export const ERASE = 'erase'
export const PAD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0', ERASE] as const
export type PadKey = (typeof PAD_KEYS)[number]

const MAX_DIGITS = 9

/** Texte du champ après un appui sur le pavé. Un montant trop long n'est pas modifié. */
export function pressKey(value: string, key: PadKey) {
    if (key === ERASE) return value.slice(0, -1)
    const next = (value + key).replace(/^0+(?=\d)/, '')
    return next.length > MAX_DIGITS ? value : next
}

/** Billets en circulation. Une autre monnaie n'a pas de proposition, hors le montant exact. */
const NOTES: Record<string, number[]> = { FDJ: [1000, 2000, 5000, 10000], DJF: [1000, 2000, 5000, 10000] }
const MAX_SUGGESTIONS = 4

/** Ce que le client donne le plus souvent : le montant exact, l'appoint en billets de 1 000, puis un seul billet ou plusieurs gros. */
export function suggestCash(total: number, currency: string) {
    const amounts = (NOTES[currency] ?? [])
        .filter((note) => note !== 2000 || total <= note) // Deux billets de 2 000 et plus : le pavé suffit.
        .map((note) => Math.ceil(total / note) * note)
    return [...new Set([total, ...amounts])].sort((a, b) => a - b).slice(0, MAX_SUGGESTIONS)
}
