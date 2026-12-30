'use client'

import { useId } from 'react'
import { Delete } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ERASE, PAD_KEYS, pressKey } from '@/lib/numeric-pad'
import { cn } from '@/lib/utils'

/** Garde le curseur dans le champ : sinon, la touche Entrée du clavier rappuierait sur le bouton touché. */
const keepFocus = (event: React.MouseEvent) => event.preventDefault()

/** Bouton de choix, assez grand pour le doigt. */
export function ChoiceButton({ selected = false, className, ...props }: React.ComponentProps<'button'> & { selected?: boolean }) {
    return (
        <button
            type="button"
            className={cn(
                'h-11 touch-manipulation rounded-lg border px-1 text-sm font-medium transition-colors select-none active:bg-muted disabled:opacity-40',
                selected ? 'border-primary bg-primary text-primary-foreground active:bg-primary' : 'hover:bg-muted',
                className
            )}
            {...props}
        />
    )
}

/**
 * Nombre saisi au doigt sur le pavé, ou au clavier. `inputMode="none"` empêche le clavier de
 * l'appareil de recouvrir la caisse ; un vrai clavier fonctionne toujours.
 */
export function AmountField({ label, value, onChange, suggestions = [], ...input }: {
    label: string; value: string; onChange: (value: string) => void
    suggestions?: { label: string; value: string }[]
} & Omit<React.ComponentProps<'input'>, 'value' | 'onChange' | 'type' | 'inputMode' | 'className'>) {
    const id = useId()
    return (
        <div className="space-y-2">
            <Label htmlFor={id}>{label}</Label>
            <Input {...input} id={id} type="number" inputMode="none" value={value} onChange={(event) => onChange(event.target.value)} className="h-12 [appearance:textfield] text-lg md:text-lg [&::-webkit-inner-spin-button]:appearance-none" />
            {suggestions.length > 0 && (
                <div className="grid auto-cols-fr grid-flow-col gap-2">
                    {suggestions.map((suggestion) => (
                        <ChoiceButton key={suggestion.value} className="whitespace-nowrap" onMouseDown={keepFocus} onClick={() => onChange(suggestion.value)}>{suggestion.label}</ChoiceButton>
                    ))}
                </div>
            )}
            <div role="group" aria-label="Pavé numérique" className="grid grid-cols-3 gap-2">
                {PAD_KEYS.map((key) => (
                    <ChoiceButton key={key} tabIndex={-1} className="h-12 text-lg" aria-label={key === ERASE ? 'Effacer' : undefined} onMouseDown={keepFocus} onClick={() => onChange(pressKey(value, key))}>
                        {key === ERASE ? <Delete className="mx-auto h-5 w-5" /> : key}
                    </ChoiceButton>
                ))}
            </div>
        </div>
    )
}
