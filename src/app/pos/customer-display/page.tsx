import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { CustomerDisplay } from './customer-display'

export const metadata: Metadata = { title: 'Écran client' }

export default async function CustomerDisplayPage() {
    const supabase = await createClient()

    const {
        data: { user },
    } = await supabase.auth.getUser()

    if (!user) redirect('/login')

    // Uniquement des informations publiques du restaurant.
    const { data: profile } = await supabase
        .from('profiles')
        .select('restaurant_id, restaurants(name, logo_url, currency)')
        .eq('user_id', user.id)
        .single()

    if (!profile) redirect('/login')

    const restaurant = [profile.restaurants].flat()[0]

    return (
        <CustomerDisplay
            restaurantId={profile.restaurant_id}
            name={restaurant?.name || 'Restaurant'}
            logoUrl={restaurant?.logo_url || null}
            currency={restaurant?.currency || 'FDJ'}
        />
    )
}
