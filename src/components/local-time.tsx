'use client'

import { useSyncExternalStore } from 'react'

const never = () => () => {}

/** Date à l'heure de l'appareil. Le serveur ne la connaît pas : elle s'affiche une fois la page ouverte. */
export function LocalTime({ value }: { value: string }) {
    const isBrowser = useSyncExternalStore(never, () => true, () => false)
    return (
        <time dateTime={value}>
            {isBrowser && new Date(value).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
        </time>
    )
}
