'use client'

import Image from 'next/image'
import { useEffect, useState } from 'react'
import { CircleCheck, Maximize } from 'lucide-react'
import { displayChannelName, findChangedLine } from '@/lib/customer-display/state'
import type { DisplayMessage, DisplayOrder, DisplayPayment, DisplayState } from '@/lib/customer-display/state'
import { FULLSCREEN_MESSAGE } from '@/lib/customer-display/window'
import { formatPrice } from '@/lib/formatters'
import { cn } from '@/lib/utils'

const linesOf = (state: DisplayState) => (state.status === 'order' ? state.order.lines : [])

// Refusé sans clic récent : le bouton et F11 restent disponibles.
const enterFullscreen = () => { document.documentElement.requestFullscreen().catch(() => {}) }

/**
 * Écran tourné vers le client, en lecture seule : il affiche ce que la caisse
 * diffuse et ne peut rien lui renvoyer. L'aplat de couleur suit la vente : tout
 * l'écran à l'accueil et au paiement, resserré autour du total entre les deux.
 */
export function CustomerDisplay({ restaurantId, name, logoUrl, currency }: {
    restaurantId: string; name: string; logoUrl: string | null; currency: string
}) {
    const [{ state, changedLine }, setView] = useState<{ state: DisplayState; changedLine: number }>({
        state: { status: 'idle' }, changedLine: -1,
    })

    useEffect(() => {
        const channel = new BroadcastChannel(displayChannelName(restaurantId))
        channel.onmessage = ({ data }: MessageEvent<DisplayMessage>) => {
            if (data.type !== 'state') return
            setView((current) => ({
                state: data.state,
                changedLine: findChangedLine(linesOf(current.state), linesOf(data.state)),
            }))
        }
        channel.postMessage({ type: 'hello' } satisfies DisplayMessage)
        return () => channel.close()
    }, [restaurantId])

    useEffect(() => {
        const onMessage = ({ origin, data }: MessageEvent) => {
            if (origin === window.location.origin && data === FULLSCREEN_MESSAGE) enterFullscreen()
        }
        window.addEventListener('message', onMessage)
        return () => window.removeEventListener('message', onMessage)
    }, [])

    const inOrder = state.status === 'order'

    return (
        <main className="flex h-dvh select-none flex-col overflow-hidden bg-background landscape:flex-row">
            <section className="min-h-0 min-w-0 flex-1 overflow-hidden">
                {inOrder && <OrderLines order={state.order} changedLine={changedLine} currency={currency} />}
            </section>

            <section
                aria-live="polite"
                className={cn(
                    'relative flex shrink-0 flex-col overflow-hidden bg-primary p-[clamp(1.25rem,3vw,3rem)] text-primary-foreground transition-[flex-basis] duration-500 ease-out motion-reduce:transition-none',
                    inOrder ? 'basis-[40%] justify-between landscape:basis-[38%]' : 'basis-full items-center justify-center text-center'
                )}
            >
                {state.status === 'idle' && (
                    <>
                        <Logo url={logoUrl} className="mb-[4vh] size-[clamp(6rem,24vh,16rem)]" />
                        <p className="text-[clamp(1.5rem,3vmax,3rem)]">Bienvenue chez</p>
                        <h1 className="text-[clamp(2.5rem,7vmax,7rem)] font-bold leading-tight text-balance">{name}</h1>
                    </>
                )}

                {inOrder && (
                    <>
                        <div className="flex items-center gap-4">
                            <Logo url={logoUrl} className="size-14" />
                            <p className="text-[clamp(1.125rem,1.6vmax,1.75rem)] font-semibold leading-tight">{name}</p>
                        </div>
                        <Totals order={state.order} currency={currency} />
                    </>
                )}

                {state.status === 'paid' && <Paid payment={state.payment} currency={currency} />}

                <button
                    type="button"
                    onClick={enterFullscreen}
                    className="absolute top-3 right-3 flex h-11 items-center gap-2 rounded-lg px-3 text-sm outline-none hover:bg-black/10 focus-visible:ring-2 focus-visible:ring-current [:root:fullscreen_&]:hidden [@media(display-mode:fullscreen)]:hidden"
                >
                    <Maximize className="size-4" /> Plein écran
                </button>
            </section>
        </main>
    )
}

function Logo({ url, className }: { url: string | null; className: string }) {
    if (!url) return null
    return <Image src={url} alt="" width={256} height={256} unoptimized className={cn('rounded-xl bg-white object-contain', className)} />
}

function OrderLines({ order, changedLine, currency }: { order: DisplayOrder; changedLine: number; currency: string }) {
    return (
        <div className="flex h-full flex-col">
            <h1 className="shrink-0 px-[clamp(1.25rem,3vmax,3rem)] pt-[clamp(1.25rem,3vmax,3rem)] pb-4 text-[clamp(1.5rem,2.4vmax,2.5rem)] font-bold">
                Votre commande
            </h1>
            <ul className="scrollbar-hide min-h-0 flex-1 overflow-y-auto px-[clamp(0.5rem,2vw,2rem)] pb-6">
                {order.lines.map((line, index) => (
                    <li
                        key={index}
                        // Une longue commande défile jusqu'au produit qui vient de changer.
                        ref={index === changedLine ? (row) => { row?.scrollIntoView({ block: 'nearest' }) } : undefined}
                        className={cn(
                            'grid grid-cols-[auto_1fr_auto] items-baseline gap-x-4 rounded-lg px-[clamp(0.75rem,1vmax,1rem)] py-3 text-[clamp(1.125rem,1.8vmax,2rem)] tabular-nums',
                            index === changedLine && 'bg-primary/10'
                        )}
                    >
                        <span className="min-w-[2.5ch] font-bold text-primary">{line.quantity} ×</span>
                        <span className="min-w-0">
                            <span className="block font-semibold leading-snug break-words">{line.name}</span>
                            <span className="block text-[0.78em] text-muted-foreground">{formatPrice(line.unitPrice, currency)} l’unité</span>
                        </span>
                        <span className="font-semibold whitespace-nowrap">{formatPrice(line.total, currency)}</span>
                    </li>
                ))}
            </ul>
        </div>
    )
}

function Totals({ order, currency }: { order: DisplayOrder; currency: string }) {
    const rows = [
        { label: 'Sous-total', value: order.subtotal, visible: true },
        { label: 'Remise', value: -order.discount, visible: order.discount > 0 },
        { label: 'Taxes', value: order.tax, visible: order.tax > 0 },
    ]
    return (
        <dl className="text-[clamp(1.125rem,1.6vmax,1.75rem)] tabular-nums">
            {rows.filter(({ visible }) => visible).map(({ label, value }) => (
                <div key={label} className="flex justify-between gap-4 py-1">
                    <dt>{label}</dt><dd className="whitespace-nowrap">{formatPrice(value, currency)}</dd>
                </div>
            ))}
            <dt className="mt-3 text-[1.2em] font-semibold">Total à payer</dt>
            <dd className="text-[clamp(2.25rem,4.2vmax,5rem)] font-bold leading-tight whitespace-nowrap">{formatPrice(order.total, currency)}</dd>
        </dl>
    )
}

function Paid({ payment, currency }: { payment: DisplayPayment; currency: string }) {
    return (
        <>
            <CircleCheck className="mb-[3vh] size-[clamp(5rem,18vh,11rem)]" strokeWidth={1.5} />
            <h1 className="text-[clamp(2rem,5vmax,5rem)] font-bold leading-tight">Paiement confirmé</h1>
            <p className="text-[clamp(1.75rem,4vmax,4rem)] font-semibold tabular-nums">{formatPrice(payment.total, currency)}</p>
            {payment.change > 0 && (
                <p className="mt-[2vh] text-[clamp(1.25rem,2.2vmax,2.25rem)] tabular-nums">
                    Reçu {formatPrice(payment.received, currency)}, rendu {formatPrice(payment.change, currency)}
                </p>
            )}
            <p className="mt-[5vh] text-[clamp(1.5rem,3vmax,3rem)]">Merci et à bientôt !</p>
        </>
    )
}
