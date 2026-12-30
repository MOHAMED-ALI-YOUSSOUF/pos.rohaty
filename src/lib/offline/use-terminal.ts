import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { readTerminal, saveTerminal } from './db'
import type { Terminal } from './db'

const RETRY_MS = 10_000

/** Identité de cette caisse. Le serveur lui donne son numéro à la première connexion. */
async function identifyTerminal(restaurantId: string, online: boolean) {
    const terminal = await readTerminal(restaurantId)
    if (terminal.number !== null || !online) return terminal

    const { data, error } = await createClient().rpc('register_terminal', { p_terminal_id: terminal.id })
    if (error) throw error
    const registered: Terminal = { ...terminal, number: data }
    await saveTerminal(restaurantId, registered)
    return registered
}

/** `null` tant que la caisse n'est pas identifiée : elle peut vendre quand même. */
export function useTerminal(restaurantId: string, online: boolean) {
    const [terminal, setTerminal] = useState<Terminal | null>(null)

    useEffect(() => {
        let timer: ReturnType<typeof setTimeout>
        let stopped = false

        const identify = async () => {
            try {
                const identified = await identifyTerminal(restaurantId, online)
                if (!stopped) setTerminal(identified)
            } catch (error) {
                console.error('Caisse non identifiée', error)
                // Sans nouvel essai, toutes les ventes de la journée resteraient sans numéro de caisse.
                if (!stopped) timer = setTimeout(identify, RETRY_MS)
            }
        }
        void identify()

        return () => {
            stopped = true
            clearTimeout(timer)
        }
    }, [restaurantId, online])

    return terminal
}
