import { SignOutButton } from './sign-out-button'

/** La base refuse déjà tout à un compte désactivé : cette page lui dit pourquoi. */
export function AccountDisabled() {
    return (
        <main className="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-center">
            <h1 className="text-xl font-bold">Compte désactivé</h1>
            <p className="text-sm text-muted-foreground">Demandez au gérant du restaurant de réactiver votre accès.</p>
            <SignOutButton />
        </main>
    )
}
