'use server'

import { redirect } from 'next/navigation'
import { createClient } from './server'

export async function signOut() {
    const supabase = await createClient()
    // « local » : cet appareil seulement. Par défaut, toutes les caisses du même compte seraient déconnectées.
    await supabase.auth.signOut({ scope: 'local' })
    redirect('/login')
}
