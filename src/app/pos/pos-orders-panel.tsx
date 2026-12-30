'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { ArrowLeft, CreditCard, Printer } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { formatPrice } from '@/lib/formatters'
import { WaitingSales } from '@/components/pos/waiting-sales'
import { ORDER_STATUS, ORDER_TYPE, PAYMENT_METHOD, PAYMENT_METHODS } from '@/lib/constants'
import type { PaymentMethod } from '@/lib/constants'
import type { PosOrder } from '@/types'
import { addOfflinePayment, forgetOpenOrder, OfflineSaleError, readOpenOrders } from '@/lib/offline/db'
import { fetchOrders, isOpen } from '@/lib/offline/orders'
import { offlineSaleAdded } from '@/lib/offline/sync'
import { orderLabel } from '@/lib/order-label'
import { cancelOrder } from '@/lib/services/orders'
import { payOrder } from '@/lib/services/payments'
import { isUncertain, saleErrorMessage } from '@/lib/services/sale-rpc'
import { printReceipt } from '@/lib/printing/qz'
import { useConnectionStore } from '@/stores/connection-store'
import { useCustomerDisplayStore } from '@/stores/customer-display-store'
import { useOfflineSalesStore } from '@/stores/offline-sales-store'

const waitingOrderIds = () => new Set(useOfflineSalesStore.getState().sales.map(({ orderId }) => orderId))

/** Hors connexion, seules les commandes de cette caisse sont connues. En ligne, ce qui attend son envoi vient d'ici. */
async function readOrders(restaurantId: string, terminalId: string | null, online: boolean) {
    if (!online) return readOpenOrders(restaurantId)
    const orders = await fetchOrders(restaurantId, terminalId)
    const waiting = waitingOrderIds()
    if (waiting.size === 0) return orders
    const kept = await readOpenOrders(restaurantId).catch(() => [])
    return [...kept.filter(({ id }) => waiting.has(id)), ...orders.filter(({ id }) => !waiting.has(id))]
}

/** Un même encaissement garde son identifiant, même refermé puis rouvert : il n'est compté qu'une fois. */
const paymentIds = new Map<string, string>()
function paymentIdOf(orderId: string) {
    const id = paymentIds.get(orderId) ?? crypto.randomUUID()
    paymentIds.set(orderId, id)
    return id
}

function matchesTableQuery(order: PosOrder, q: string) {
    if (!q) return true
    if (order.order_type === ORDER_TYPE.TAKEAWAY) {
        return (
            'à emporter'.includes(q) ||
            'emporter'.includes(q) ||
            'takeaway'.includes(q)
        )
    }
    const name = order.restaurant_tables?.name?.toLowerCase() || ''
    return name.includes(q)
}

export function PosOrdersPanel({
    restaurantId,
    currency,
    restaurantName,
    receiptPrinterName,
    enabledPaymentMethods,
    canCash,
    sellerId,
    terminalId,
    online,
    onPrint,
    onBackToCart,
}: {
    restaurantId: string
    currency: string
    restaurantName: string
    receiptPrinterName: string | null
    enabledPaymentMethods: PaymentMethod[]
    /** Faux pour un serveur : il ne peut ni encaisser ni annuler. */
    canCash: boolean
    sellerId: string
    terminalId: string | null
    online: boolean
    onPrint: (kind: 'receipt' | 'kitchen', orderId: string, label: string, print: () => Promise<void>) => Promise<void>
    onBackToCart: () => void
}) {
    const paymentMethods = PAYMENT_METHODS.filter(({ id }) => enabledPaymentMethods.includes(id))
    const defaultPaymentMethod = paymentMethods[0]?.id ?? PAYMENT_METHOD.CASH
    const acceptsCash = enabledPaymentMethods.includes(PAYMENT_METHOD.CASH)
    const [orders, setOrders] = useState<PosOrder[]>([])
    const [loading, setLoading] = useState(true)
    /** Faux tant qu'aucune liste n'est arrivée : ne jamais afficher « Aucune » sans le savoir. */
    const [loaded, setLoaded] = useState(false)
    const [view, setView] = useState<'list' | 'pay'>('list')
    const [selected, setSelected] = useState<PosOrder | null>(null)
    /** Identifie l'encaissement ouvert : gardé pour chaque nouvel essai, il n'est compté qu'une fois. */
    const [paymentId, setPaymentId] = useState('')
    const [method, setMethod] = useState<PaymentMethod>(defaultPaymentMethod)
    const [received, setReceived] = useState('')
    const [paying, setPaying] = useState(false)
    const [cancelId, setCancelId] = useState<string | null>(null)
    const [cancelLabel, setCancelLabel] = useState('')
    const [cancelling, setCancelling] = useState(false)
    const [tableQuery, setTableQuery] = useState('')
    const { showOrder, hideOrder, showPayment } = useCustomerDisplayStore()
    const sales = useOfflineSalesStore((state) => state.sales)
    const waitingOrders = useMemo(() => new Set(sales.map(({ orderId }) => orderId)), [sales])
    const waitingIds = sales.map(({ id }) => id).join()

    const lastLoad = useRef(0)
    const loadOrders = useCallback(async () => {
        const load = ++lastLoad.current
        setLoading(true)
        try {
            const next = await readOrders(restaurantId, terminalId, online)
            // La connexion a changé pendant la lecture : une autre liste, plus juste, est en route.
            if (load !== lastLoad.current) return
            setOrders(next)
            setLoaded(true)
        } catch (error: unknown) {
            console.error(error)
            if (load !== lastLoad.current) return
            if (online) toast.error('Liste des commandes indisponible')
            else setLoaded(false)
        }
        setLoading(false)
    }, [restaurantId, terminalId, online])

    // Relue aussi quand la connexion change, et quand une vente est gardée ici ou envoyée.
    useEffect(() => {
        const pending = Promise.resolve().then(loadOrders)
        return () => { void pending }
    }, [loadOrders, waitingIds])

    // L'écran client suit la commande ouverte pour encaissement, puis revient au panier.
    useEffect(() => {
        if (!selected) return
        showOrder({
            lines: selected.order_items.map((item) => ({
                name: item.product_name, quantity: item.quantity,
                unitPrice: Number(item.unit_price), total: Number(item.total),
            })),
            subtotal: Number(selected.subtotal), discount: Number(selected.discount), tax: 0, total: Number(selected.total),
        })
    }, [selected, showOrder])
    useEffect(() => {
        if (selected) return hideOrder
    }, [selected, hideOrder])

    const openOrders = useMemo(
        () => orders.filter(isOpen),
        [orders]
    )

    const paidOrders = useMemo(
        () => orders.filter((o) => o.status === ORDER_STATUS.PAID).slice(0, 10),
        [orders]
    )

    const filteredOpenOrders = useMemo(() => {
        const q = tableQuery.trim().toLowerCase()
        if (!q) return openOrders
        return openOrders.filter((order) => matchesTableQuery(order, q))
    }, [openOrders, tableQuery])

    const filteredPaidOrders = useMemo(() => {
        const q = tableQuery.trim().toLowerCase()
        if (!q) return paidOrders
        return paidOrders.filter((order) => matchesTableQuery(order, q))
    }, [paidOrders, tableQuery])

    /** Vrai si le serveur ne peut pas encaisser cette commande : hors connexion, ou pas encore envoyée. */
    const isKeptHere = (order: PosOrder) => !online || waitingOrders.has(order.id)
    const cashOnly = !!selected && isKeptHere(selected)

    const startPay = (order: PosOrder) => {
        setSelected(order)
        setPaymentId(paymentIdOf(order.id))
        setMethod(isKeptHere(order) ? PAYMENT_METHOD.CASH : defaultPaymentMethod)
        setReceived('')
        setView('pay')
    }

    const total = Number(selected?.total || 0)
    const receivedNum = parseFloat(received) || 0
    const change = method === 'CASH' ? Math.max(0, receivedNum - total) : 0
    const canPay =
        !!selected &&
        selected.status !== 'PAID' &&
        (method === 'CASH' ? receivedNum >= total : !cashOnly)

    /** Sans réponse, l'opération peut être refaite telle quelle ; refusée, la liste affichée n'est plus à jour. */
    const handleSaleError = (error: unknown, action: string) => {
        if (isUncertain(error)) {
            toast.error(`Réponse du serveur non reçue. Appuyez de nouveau sur « ${action} » : l’opération ne sera comptée qu’une fois.`, { duration: 15_000 })
            void useConnectionStore.getState().check()
            return
        }
        toast.error(saleErrorMessage(error), { duration: 10_000 })
        setCancelId(null)
        setView('list')
        setSelected(null)
        loadOrders()
    }

    const handlePay = async () => {
        if (!selected || !canPay) return
        const label = orderLabel(selected)
        const receivedAmount = method === PAYMENT_METHOD.CASH ? receivedNum : null
        setPaying(true)

        if (cashOnly) {
            try {
                await addOfflinePayment({ paymentId, orderId: selected.id, sellerId, received: receivedNum })
            } catch (error: unknown) {
                console.error(error)
                toast.error(error instanceof OfflineSaleError ? error.message : 'Paiement non enregistré : cet appareil n’arrive pas à le garder. Attendez le retour d’Internet.', { duration: 15_000 })
                setPaying(false)
                return
            }
            void offlineSaleAdded(restaurantId)
        } else {
            try {
                await payOrder(createClient(), { paymentId, orderId: selected.id, method, received: receivedAmount, terminalId })
            } catch (error: unknown) {
                handleSaleError(error, 'Encaisser')
                setPaying(false)
                return
            }
            await forgetOpenOrder(selected.id).catch((error) => console.error(error))
        }

        toast.success(`Commande ${label} payée${cashOnly ? ' hors connexion' : ''}`)
        showPayment({ total, received: receivedNum, change })
        void onPrint('receipt', selected.id, label, () => printReceipt(receiptPrinterName, {
            restaurantName, orderLabel: label,
            tableLabel: selected.order_type === ORDER_TYPE.TAKEAWAY ? 'À emporter' : selected.restaurant_tables?.name || 'Table', createdAt: selected.created_at,
            items: selected.order_items.map(item => ({ name: item.product_name, quantity: item.quantity, unitPrice: item.unit_price, total: item.total, note: item.note })),
            currency, subtotal: total, discount: 0, total, paymentMethod: method,
            receivedAmount: receivedAmount ?? total,
            changeAmount: change,
        }))
        setPaying(false)
        setView('list')
        setSelected(null)
        loadOrders()
    }

    const confirmCancel = async () => {
        if (!cancelId) return
        setCancelling(true)
        try {
            await cancelOrder(createClient(), cancelId)
        } catch (error: unknown) {
            handleSaleError(error, 'Confirmer')
            setCancelling(false)
            return
        }

        await forgetOpenOrder(cancelId).catch((error) => console.error(error))
        toast.success(`Commande ${cancelLabel} annulée`)
        setCancelId(null)
        setCancelling(false)
        if (selected?.id === cancelId) {
            setView('list')
            setSelected(null)
        }
        loadOrders()
    }

    // ---------- Vue encaissement ----------
    if (view === 'pay' && selected) {
        return (
            <div className="flex flex-col h-full min-h-0 overflow-hidden">
                <div className="p-3 border-b flex items-center gap-2 shrink-0">
                    <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        onClick={() => {
                            setView('list')
                            setSelected(null)
                        }}
                    >
                        <ArrowLeft className="h-4 w-4" />
                    </Button>
                    <div className="min-w-0">
                        <p className="text-sm font-semibold">Encaissement</p>
                        <p className="text-xs text-muted-foreground">
                            {orderLabel(selected)}
                        </p>
                    </div>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto">
                    <div className="p-3 space-y-3">
                        {selected.order_items.map((item, i) => (
                            <div key={i} className="flex justify-between text-sm gap-2">
                                <span className="min-w-0 break-words">
                                    {item.quantity}× {item.product_name}
                                </span>
                                <span className="font-medium shrink-0">
                                    {formatPrice(Number(item.total), currency)}
                                </span>
                            </div>
                        ))}

                        <div className="border-t pt-3 flex justify-between font-bold text-lg">
                            <span>Total</span>
                            <span className="text-primary">{formatPrice(total, currency)}</span>
                        </div>

                        <div className="grid grid-cols-2 gap-2 pt-2">
                            {paymentMethods.map((m) => (
                                <button
                                    key={m.id}
                                    type="button"
                                    disabled={cashOnly && m.id !== PAYMENT_METHOD.CASH}
                                    onClick={() => setMethod(m.id)}
                                    className={cn(
                                        'h-10 rounded-lg border text-sm font-medium disabled:pointer-events-none disabled:opacity-40',
                                        method === m.id
                                            ? 'bg-primary text-primary-foreground border-primary'
                                            : 'hover:bg-muted'
                                    )}
                                >
                                    {m.label}
                                </button>
                            ))}
                        </div>

                        {cashOnly && (
                            <p role="alert" className="text-sm text-amber-800">
                                {online ? 'Commande pas encore envoyée au serveur : espèces seulement.' : 'Hors connexion : espèces seulement, pour les commandes de cette caisse.'}
                            </p>
                        )}

                        {method === 'CASH' && (
                            <div className="space-y-2 pt-2">
                                <Label>Montant reçu</Label>
                                <Input
                                    type="number"
                                    min={total}
                                    value={received}
                                    onChange={(e) => setReceived(e.target.value)}
                                    className="h-11 text-lg"
                                    placeholder={String(total)}
                                />
                                <div className="flex justify-between text-sm">
                                    <span className="text-muted-foreground">Rendu</span>
                                    <span className="font-bold">{formatPrice(change, currency)}</span>
                                </div>
                            </div>
                        )}
                    </div>
                </div>

                <div className="p-3 border-t space-y-2 shrink-0 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                    <Button
                        className="w-full h-12 font-semibold"
                        disabled={!canPay || paying}
                        onClick={handlePay}
                    >
                        <CreditCard className="mr-2 h-4 w-4" />
                        {paying ? 'Encaissement...' : 'Encaisser'}
                    </Button>
                    <Button
                        variant="ghost"
                        className="w-full text-destructive"
                        disabled={cashOnly}
                        onClick={() => {
                            setCancelId(selected.id)
                            setCancelLabel(orderLabel(selected))
                        }}
                    >
                        Annuler la commande
                    </Button>
                </div>

                <CancelDialog
                    open={!!cancelId}
                    label={cancelLabel}
                    loading={cancelling}
                    onClose={() => setCancelId(null)}
                    onConfirm={confirmCancel}
                />
            </div>
        )
    }

    // ---------- Vue liste ----------
    return (
        <div className="flex flex-col h-full min-h-0 overflow-hidden">
            <div className="p-3 border-b flex items-center justify-between gap-2 shrink-0">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                    Commandes
                </p>
                <Button variant="ghost" size="sm" onClick={onBackToCart}>
                    Nouvelle
                </Button>
            </div>

            <div className="p-3 border-b shrink-0">
                <Input
                    value={tableQuery}
                    onChange={(e) => setTableQuery(e.target.value)}
                    placeholder="Rechercher table… (ex: 3, Terrasse)"
                    className="h-9"
                />
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto">
                <div className="p-3 space-y-4">
                    <WaitingSales currency={currency} canCash={canCash} />
                    {loading && !loaded ? (
                        <p className="text-sm text-muted-foreground text-center py-8">
                            Chargement…
                        </p>
                    ) : !loaded ? (
                        <div className="space-y-3 py-8 text-center text-sm text-muted-foreground">
                            <p>{online ? 'La liste n’a pas pu être chargée.' : 'Liste indisponible sur cet appareil. Elle s’affichera au retour d’Internet.'}</p>
                            {online && <Button variant="outline" onClick={loadOrders}>Réessayer</Button>}
                        </div>
                    ) : (
                        <>
                            <div>
                                <p className="text-xs font-semibold mb-2">À encaisser</p>
                                {!online && <p className="mb-2 text-xs text-muted-foreground">Hors connexion : commandes de cette caisse seulement.</p>}
                                {filteredOpenOrders.length === 0 ? (
                                    <p className="text-sm text-muted-foreground">Aucune</p>
                                ) : (
                                    <div className="space-y-2">
                                        {filteredOpenOrders.map((order) => (
                                            <div
                                                key={order.id}
                                                className="rounded-lg border p-3 space-y-2"
                                            >
                                                <div className="flex justify-between gap-2">
                                                    <div className="min-w-0">
                                                        <p className="font-bold text-sm">
                                                            {orderLabel(order)}
                                                            {order.order_number !== null && order.offline_number && (
                                                                <span className="font-normal text-muted-foreground"> (ticket {order.offline_number})</span>
                                                            )}
                                                        </p>
                                                        <p className="text-xs text-muted-foreground">
                                                            {order.order_type === 'TAKEAWAY'
                                                                ? 'À emporter'
                                                                : order.restaurant_tables?.name || '—'}
                                                            {' · '}
                                                            {new Date(order.created_at).toLocaleTimeString(
                                                                'fr-FR',
                                                                { hour: '2-digit', minute: '2-digit' }
                                                            )}
                                                        </p>
                                                    </div>
                                                    <Badge variant="default">Cuisine</Badge>
                                                </div>
                                                <p className="font-semibold text-sm">
                                                    {formatPrice(order.total, currency)}
                                                </p>
                                                <div className="flex gap-2">
                                                    {canCash && <Button
                                                        size="sm"
                                                        className="flex-1"
                                                        disabled={isKeptHere(order) && !acceptsCash}
                                                        onClick={() => startPay(order)}
                                                    >
                                                        Encaisser
                                                    </Button>}
                                                    <Button
                                                        size="sm"
                                                        variant="outline"
                                                        aria-label="Imprimer le ticket cuisine"
                                                        disabled={isKeptHere(order)}
                                                        onClick={() =>
                                                            window.open(
                                                                `/print/kitchen/${order.id}`,
                                                                '_blank',
                                                                'noopener,width=420,height=720'
                                                            )
                                                        }
                                                    >
                                                        <Printer className="h-3.5 w-3.5" />
                                                    </Button>
                                                    {canCash && <Button
                                                        size="sm"
                                                        variant="ghost"
                                                        className="text-destructive"
                                                        disabled={isKeptHere(order)}
                                                        onClick={() => {
                                                            setCancelId(order.id)
                                                            setCancelLabel(orderLabel(order))
                                                        }}
                                                    >
                                                        Annuler
                                                    </Button>}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>

                            {filteredPaidOrders.length > 0 && (
                                <div>
                                    <p className="text-xs font-semibold mb-2">Payées (récentes)</p>
                                    <div className="space-y-2">
                                        {filteredPaidOrders.map((order) => (
                                            <div
                                                key={order.id}
                                                className="rounded-lg border p-3 flex items-center justify-between gap-2"
                                            >
                                                <div className="min-w-0">
                                                    <p className="font-medium text-sm">
                                                        {orderLabel(order)}
                                                        {order.offline_number && <span className="font-normal text-muted-foreground"> (ticket {order.offline_number})</span>}
                                                    </p>
                                                    <p className="text-xs text-muted-foreground">
                                                        {order.order_type === 'TAKEAWAY'
                                                            ? 'À emporter'
                                                            : order.restaurant_tables?.name || '—'}
                                                        {' · '}
                                                        {formatPrice(order.total, currency)}
                                                    </p>
                                                </div>
                                                <Button
                                                    size="sm"
                                                    variant="outline"
                                                    onClick={() =>
                                                        window.open(
                                                            `/print/receipt/${order.id}`,
                                                            '_blank',
                                                            'noopener,width=420,height=720'
                                                        )
                                                    }
                                                >
                                                    Ticket
                                                </Button>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </>
                    )}
                </div>
            </div>

            <CancelDialog
                open={!!cancelId}
                label={cancelLabel}
                loading={cancelling}
                onClose={() => setCancelId(null)}
                onConfirm={confirmCancel}
            />
        </div>
    )
}

function CancelDialog({
    open,
    label,
    loading,
    onClose,
    onConfirm,
}: {
    open: boolean
    label: string
    loading: boolean
    onClose: () => void
    onConfirm: () => void
}) {
    return (
        <AlertDialog open={open} onOpenChange={(v) => !v && onClose()}>
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>
                        Annuler la commande {label} ?
                    </AlertDialogTitle>
                    <AlertDialogDescription>
                        Statut → Annulée. Pas de ticket client.
                    </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <AlertDialogCancel disabled={loading}>Retour</AlertDialogCancel>
                    <AlertDialogAction
                        onClick={onConfirm}
                        disabled={loading}
                        className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                    >
                        {loading ? 'Annulation...' : 'Confirmer'}
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    )
}
