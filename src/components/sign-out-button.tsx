'use client'

import { LogOut } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { forgetRegister } from '@/lib/offline/cart'
import { signOut } from '@/lib/supabase/sign-out'

export function SignOutButton({ disabled }: { disabled?: boolean }) {
    return (
        <form action={signOut} onSubmit={forgetRegister}>
            <Button type="submit" variant="outline" size="touch" disabled={disabled} title="Déconnexion">
                <LogOut className="h-4 w-4 sm:mr-1" /><span className="hidden sm:inline">Déconnexion</span>
            </Button>
        </form>
    )
}
