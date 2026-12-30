import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'

// Le manifeste n'est lié qu'à la caisse : les clients du menu QR n'ont pas à l'installer.
export const metadata: Metadata = { title: 'Rohaty POS', manifest: '/manifest.webmanifest' }

export default async function PosLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  return (
    <div className="h-screen overflow-hidden bg-muted/30">
      {children}
    </div>
  )
}