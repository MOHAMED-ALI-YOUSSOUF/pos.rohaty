'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { useOrderStore } from '@/stores/order-store'
import { useCustomerDisplayStore } from '@/stores/customer-display-store'
import { useConnectionStore, watchConnection } from '@/stores/connection-store'
import { saveRegister } from '@/lib/offline/db'
import { cartSaved } from '@/lib/offline/cart'
import { useKeptCart } from '@/lib/offline/use-kept-cart'
import { useTerminal } from '@/lib/offline/use-terminal'
import { publishCustomerDisplay } from '@/lib/customer-display/publish'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogFooter,
} from '@/components/ui/dialog'
import {
    Minus,
    Plus,
    Trash2,
    Send,
    ShoppingBag,
    LayoutGrid,
    CreditCard,
} from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { PosOrdersPanel } from './pos-orders-panel'
import { CashOutDialog } from './cash-out-dialog'
import { Input } from '@base-ui/react'
import { Label } from '@/components/ui/label'
import { formatPrice } from '@/lib/formatters'
import { PAYMENT_METHOD, PAYMENT_METHODS, ORDER_TYPE } from '@/lib/constants'
import type { PaymentMethod } from '@/lib/constants'
import type { PosProps, RestaurantTable, Submission } from '@/types'
import { createOrder } from '@/lib/services/orders'
import { isSaleRefusal, isUncertain, saleErrorMessage } from '@/lib/services/sale-rpc'
import type { SaleReceipt } from '@/lib/services/sale-rpc'
import { PosHeader } from '@/components/pos/pos-header'
import { CustomerDisplayDialog } from '@/components/pos/customer-display-dialog'
import { OfflineBanner } from '@/components/pos/connection-status'
import { ProductImage } from '@/components/pos/product-image'
import { CategoryNavigation } from '@/components/pos/category-navigation'
import { printKitchenTicket, printReceipt } from '@/lib/printing/qz'


/**
 * `offline` : caisse rouverte sans Internet depuis la copie locale. On y prépare une
 * commande, mais rien n'est vendu avant le retour du serveur et de ses prix à jour.
 */
export function PosClient({ categories, products, tables, profile, offline = false }: PosProps & { offline?: boolean }) {
    const paymentMethods = PAYMENT_METHODS.filter(({ id }) =>
        profile.enabledPaymentMethods.includes(id)
    )
    const defaultPaymentMethod = paymentMethods[0]?.id ?? PAYMENT_METHOD.CASH
    const [selectedCategory, setSelectedCategory] = useState<string | 'all'>('all')
    const [tableDialogOpen, setTableDialogOpen] = useState(false)
    const [mobileTab, setMobileTab] = useState<'products' | 'order'>('products')
    type RightPanel = 'cart' | 'orders' | 'pay'
    const [panel, setPanel] = useState<RightPanel>('cart')
    const {
        orderType,
        tableId,
        tableName,
        items,
        note,
        submission,
        setOrderType,
        setTable,
        addItem,
        updateQuantity,
        removeItem,
        setNote,
        setSubmission,
        clearOrder,
        getTotal,
    } = useOrderStore()
    const { showPayment, hidePayment } = useCustomerDisplayStore()
    const [cashOutOpen, setCashOutOpen] = useState(false)
    const [displayDialogOpen, setDisplayDialogOpen] = useState(false)
    const [paymentDialogOpen, setPaymentDialogOpen] = useState(false)
    const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(defaultPaymentMethod)
    const [receivedAmount, setReceivedAmount] = useState('')
    /** Vrai tant que la réponse du serveur est attendue. */
    const [submitting, setSubmitting] = useState(false)
    const router = useRouter()

    const connected = useConnectionStore((state) => state.online)
    const online = connected && !offline

    const showOrders = useCallback(() => { setPanel('orders'); setMobileTab('order') }, [])
    const showCart = useCallback(() => { setPanel('cart'); setMobileTab('order') }, [])
    const cartReady = useKeptCart({ profileId: profile.id, products, tables, onInterrupted: showCart })
    const terminal = useTerminal(profile.restaurantId, online)
    // La base refuse aussi l'encaissement à un serveur ; ici on évite de le lui proposer.
    const canCash = profile.role !== 'WAITER'

    useEffect(() => publishCustomerDisplay(profile.restaurantId), [profile.restaurantId])
    useEffect(() => { if (!offline) return watchConnection() }, [offline])
    // Copie de quoi rouvrir la caisse sans Internet.
    useEffect(() => {
        if (offline) return
        saveRegister({ categories, products, tables, profile }).catch((error) => console.error('Catalogue non conservé', error))
    }, [offline, categories, products, tables, profile])

    const filteredProducts =
        selectedCategory === 'all'
            ? products
            : products.filter((p) => p.category_id === selectedCategory)

    const handleSelectTable = (table: RestaurantTable) => {
        setTable(table.id, table.name)
        setTableDialogOpen(false)
    }

    const handleTakeaway = () => {
        setOrderType(ORDER_TYPE.TAKEAWAY)
        // setTable(null, null)
        setTableDialogOpen(false)
    }

    const currentTotal = getTotal()

    const receivedNum = parseFloat(receivedAmount) || 0

    const change =
        paymentMethod === 'CASH'
            ? Math.max(0, receivedNum - currentTotal)
            : 0

    const canPay =
        currentTotal > 0 &&
        (paymentMethod !== 'CASH' || receivedNum >= currentTotal)


    /**
     * Envoie la vente au serveur. Sans réponse, le panier reste figé et la même vente repart
     * sous le même identifiant : le serveur rend alors la commande existante, sans doublon.
     */
    const submitOrder = async (sale: Submission) => {
        const total = getTotal()
        const isRetry = submission !== null
        setSubmitting(true)
        // Écrit sur l'appareil avant l'envoi, pour la retrouver si la caisse se ferme entre-temps.
        setSubmission(sale)
        await cartSaved()

        let order: SaleReceipt
        try {
            order = await createOrder(createClient(), { ...sale, tableId, orderType, note, items, terminalId: terminal?.id ?? null })
        } catch (error: unknown) {
            setSubmitting(false)
            setPaymentDialogOpen(false)
            if (isUncertain(error)) {
                void useConnectionStore.getState().check()
                return
            }
            toast.error(saleErrorMessage(error), { duration: 10_000 })
            // Le premier envoi a peut-être été enregistré : seul un refus de la vente elle-même libère le panier.
            if (isRetry && !isSaleRefusal(error)) return
            setSubmission(null)
            // Prix, produits, tables ou modes de paiement ont pu changer depuis l'ouverture de la caisse.
            router.refresh()
            return
        }

        const received = sale.method === PAYMENT_METHOD.CASH ? sale.received ?? total : total
        const change = received - total
        toast.success(`Commande #${order.order_number} ${sale.method ? 'encaissée' : 'envoyée'}`)
        if (sale.method) showPayment({ total, received, change })

        // Avant l'impression : une caisse fermée entre-temps ne doit pas retrouver un panier déjà vendu.
        clearOrder()
        setPaymentDialogOpen(false)
        setSubmitting(false)
        showOrders()

        const ticket = {
            restaurantName: profile.restaurantName, orderNumber: order.order_number,
            tableLabel: orderType === ORDER_TYPE.TAKEAWAY ? 'À emporter' : tableName || 'Table', createdAt: order.created_at, note,
        }
        try {
            if (sale.method) {
                await printReceipt(profile.receiptPrinterName, {
                    ...ticket, items: items.map(item => ({ name: item.productName, quantity: item.quantity, unitPrice: item.unitPrice, total: item.unitPrice * item.quantity, note: item.note })),
                    currency: profile.currency, subtotal: total, discount: 0, total, paymentMethod: sale.method, receivedAmount: received, changeAmount: change,
                })
                toast.success('Ticket client imprimé')
            } else {
                await printKitchenTicket(profile.kitchenPrinterName, { ...ticket, items: items.map(item => ({ name: item.productName, quantity: item.quantity, note: item.note })) })
                toast.success('Ticket cuisine imprimé')
            }
        } catch (error: unknown) {
            toast.error(sale.method ? 'Paiement enregistré, mais impression du reçu impossible.' : 'Commande enregistrée, mais impression cuisine impossible.')
            console.error(error)
            window.open(`/print/${sale.method ? 'receipt' : 'kitchen'}/${order.id}`, '_blank', 'noopener,width=420,height=720')
        }
    }

    /** Nouvelle vente (`method` nul : cuisine). Un double appui ne crée pas deux identifiants. */
    const startSale = (method: PaymentMethod | null) => {
        if (useOrderStore.getState().submission) return
        if (items.length === 0) {
            toast.error('Ajoutez au moins un produit')
            return
        }
        if (orderType === 'DINE_IN' && !tableId) {
            toast.error('Sélectionnez une table')
            setPaymentDialogOpen(false)
            setTableDialogOpen(true)
            return
        }
        if (method && !canPay) {
            toast.error('Montant reçu insuffisant')
            return
        }
        void submitOrder({ orderId: crypto.randomUUID(), method, received: method === PAYMENT_METHOD.CASH ? receivedNum : null })
    }

    return (
        <div className="h-[100dvh] flex flex-col bg-muted/30">
            <PosHeader restaurantName={profile.restaurantName} fullName={profile.fullName} role={profile.role} terminalNumber={terminal?.number ?? null} online={online} panel={panel} items={items}
                onShowOrders={showOrders} onShowCart={() => setPanel('cart')}
                onOpenCashOut={() => setCashOutOpen(true)} onOpenCustomerDisplay={() => setDisplayDialogOpen(true)} onToggleMobileTab={() => setMobileTab(mobileTab === 'order' ? 'products' : 'order')} />

            <OfflineBanner online={online} />

            {/* Corps */}
            <div className="flex-1 min-h-0 flex overflow-hidden">
                <CategoryNavigation variant="desktop" categories={categories} selected={selectedCategory} onSelect={setSelectedCategory} />

                {/* Produits */}
                <main
                    className={cn(
                        'flex-1 min-w-0 min-h-0 overflow-hidden flex-col bg-muted/20',
                        mobileTab === 'products' ? 'flex' : 'hidden lg:flex'
                    )}
                >
                    <CategoryNavigation variant="mobile" categories={categories} selected={selectedCategory} onSelect={setSelectedCategory} />

                    <ScrollArea className="flex-1 min-h-0 p-2 sm:p-3">
                        {filteredProducts.length === 0 ? (
                            <div className="flex flex-col items-center justify-center h-40 text-muted-foreground">
                                <ShoppingBag className="h-8 w-8 mb-2 opacity-50" />
                                <p className="text-sm">Aucun produit</p>
                            </div>
                        ) : (
                            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2 sm:gap-3">
                                {filteredProducts.map((product) => (
                                    <button
                                        key={product.id}
                                        disabled={!cartReady || !!submission}
                                        onClick={() => {
                                            hidePayment()
                                            addItem({
                                                productId: product.id,
                                                productName: product.name,
                                                unitPrice: Number(product.price),
                                            })
                                            // Sur mobile, feedback rapide
                                            if (window.innerWidth < 1024) {
                                                toast.success(product.name, { duration: 800 })
                                            }
                                        }}
                                        className={cn('product-card p-3 text-left active:scale-[0.97] transition-all', submission && 'pointer-events-none opacity-50')}
                                    >
                                        <div className="w-full aspect-square overflow-hidden rounded-md mb-2">
                                            <ProductImage url={product.image_url} name={product.name} />
                                        </div>


                                        <p className="font-semibold text-sm leading-tight line-clamp-2">
                                            {product.name}
                                        </p>
                                        {/* {product.description && (
                                            <p className="text-xs text-muted-foreground mt-1 line-clamp-1 hidden sm:block">
                                                {product.description}
                                            </p>
                                        )} */}
                                        <p className="text-sm font-bold text-primary mt2">
                                            {formatPrice(Number(product.price), profile.currency)}
                                        </p>
                                    </button>
                                ))}
                            </div>
                        )}
                    </ScrollArea>
                </main>

                {/* Commande */}
                <aside
                    className={cn(
                        'border-l bg-background h-full flex-col shrink-0 min-h-0',
                        'w-full lg:w-80',
                        mobileTab === 'order' ? 'flex' : 'hidden lg:flex'
                    )}
                >
                    {panel === 'orders' ? (
                        <PosOrdersPanel
                            restaurantId={profile.restaurantId}
                            currency={profile.currency}
                            restaurantName={profile.restaurantName}
                            receiptPrinterName={profile.receiptPrinterName}
                            enabledPaymentMethods={profile.enabledPaymentMethods}
                            canCash={canCash}
                            terminalId={terminal?.id ?? null}
                            online={online}
                            onBackToCart={() => {
                                setPanel('cart')
                            }}
                        />
                    ) : (
                        <>
                            {/* Header panier */}
                            <div className="p-3 border-b space-y-2 shrink-0">
                                <div className="flex items-center justify-between">
                                    <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                                        Commande
                                    </p>
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        className="lg:hidden h-8"
                                        onClick={() => setMobileTab('products')}
                                    >
                                        <LayoutGrid className="h-4 w-4 mr-1" />
                                        Produits
                                    </Button>
                                </div>
                                <Button
                                    variant="outline"
                                    className="w-full justify-start"
                                    disabled={!!submission}
                                    onClick={() => setTableDialogOpen(true)}
                                >
                                    {orderType === 'TAKEAWAY'
                                        ? '🛒 À emporter'
                                        : tableName
                                            ? `🪑 ${tableName}`
                                            : 'Sélectionner table…'}
                                </Button>
                            </div>

                            <ScrollArea className="flex-1 min-h-0">
                                {items.length === 0 ? (
                                    <div className="flex flex-col items-center justify-center h-40 text-muted-foreground p-4">
                                        <p className="text-sm text-center">
                                            Cliquez sur un produit pour l’ajouter
                                        </p>
                                    </div>
                                ) : (
                                    <fieldset disabled={!!submission} className="p-3 space-y-3">
                                        {items.map((item) => (
                                            <div
                                                key={item.productId}
                                                className="rounded-lg border p-3 space-y-2"
                                            >
                                                <div className="flex items-start justify-between gap-2">
                                                    <p className="font-medium text-sm leading-tight break-words min-w-0">
                                                        {item.productName}
                                                    </p>
                                                    <Button
                                                        variant="ghost"
                                                        size="icon"
                                                        className="h-7 w-7 shrink-0 text-destructive"
                                                        onClick={() => removeItem(item.productId)}
                                                    >
                                                        <Trash2 className="h-3.5 w-3.5" />
                                                    </Button>
                                                </div>
                                                <div className="flex items-center justify-between">
                                                    <div className="flex items-center gap-1">
                                                        <Button
                                                            variant="outline"
                                                            size="icon"
                                                            className="h-9 w-9"
                                                            onClick={() =>
                                                                updateQuantity(item.productId, item.quantity - 1)
                                                            }
                                                        >
                                                            <Minus className="h-3.5 w-3.5" />
                                                        </Button>
                                                        <span className="w-8 text-center font-semibold text-sm">
                                                            {item.quantity}
                                                        </span>
                                                        <Button
                                                            variant="outline"
                                                            size="icon"
                                                            className="h-9 w-9"
                                                            onClick={() =>
                                                                updateQuantity(item.productId, item.quantity + 1)
                                                            }
                                                        >
                                                            <Plus className="h-3.5 w-3.5" />
                                                        </Button>
                                                    </div>
                                                    <p className="text-sm font-semibold">
                                                        {formatPrice(item.unitPrice * item.quantity, profile.currency)}
                                                    </p>
                                                </div>
                                            </div>
                                        ))}
                                        <Textarea
                                            placeholder="Note (sans oignons…)"
                                            value={note}
                                            onChange={(e) => setNote(e.target.value)}
                                            rows={2}
                                            className="text-sm"
                                        />
                                    </fieldset>
                                )}
                            </ScrollArea>

                            <div className="border-t p-4 space-y-3 shrink-0 pb-[max(1rem,env(safe-area-inset-bottom))]">
                                <div className="flex items-center justify-between">
                                    <span className="font-medium">Total</span>
                                    <span className="text-xl font-bold text-primary">
                                        {formatPrice(getTotal(), profile.currency)}
                                    </span>
                                </div>
                                {submission && !submitting ? (
                                    <div role="alert" className="space-y-3 rounded-lg border border-amber-300 bg-amber-100 p-3 text-sm text-amber-950">
                                        <p>
                                            <strong>Réponse du serveur non reçue.</strong> Cette commande est peut-être déjà enregistrée.
                                            Vérifiez-la avant de continuer : elle ne sera pas comptée deux fois.
                                        </p>
                                        <Button className="h-12 w-full font-semibold" disabled={!online} onClick={() => submitOrder(submission)}>
                                            Vérifier la commande
                                        </Button>
                                    </div>
                                ) : (
                                    <div className={cn('grid gap-2', canCash && 'grid-cols-2')}>
                                        <Button
                                            className="h-12 text-sm font-semibold"
                                            disabled={!online || items.length === 0 || submitting}
                                            onClick={() => startSale(null)}
                                        >
                                            <Send className="mr-2 h-4 w-4" />
                                            {submission && !submission.method ? 'Envoi...' : 'Cuisine'}
                                        </Button>

                                        {canCash && (
                                            <Button
                                                variant="default"
                                                className="h-12 text-sm font-semibold"
                                                disabled={!online || items.length === 0 || submitting}
                                                onClick={() => {
                                                    setPaymentMethod(defaultPaymentMethod)
                                                    setReceivedAmount('')
                                                    setPaymentDialogOpen(true)
                                                }}
                                            >
                                                <CreditCard className="mr-2 h-4 w-4" />
                                                Encaisser
                                            </Button>
                                        )}
                                    </div>
                                )}
                            </div>
                        </>
                    )}
                </aside>
            </div>

            {/* Dialog table */}
            <Dialog open={tableDialogOpen} onOpenChange={setTableDialogOpen}>
                <DialogContent className="max-w-md">
                    <DialogHeader>
                        <DialogTitle>Type de commande</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-4 py-2">
                        <Button
                            variant="outline"
                            className="w-full h-12 justify-start text-base"
                            onClick={handleTakeaway}
                        >
                            🛒 À emporter
                        </Button>
                        <div>
                            <p className="text-sm font-medium mb-2 text-muted-foreground">Tables</p>
                            <div className="grid grid-cols-3 gap-2 max-h-60 overflow-y-auto">
                                {tables.map((table) => (
                                    <Button
                                        key={table.id}
                                        variant={tableId === table.id ? 'default' : 'outline'}
                                        className="h-12"
                                        onClick={() => handleSelectTable(table)}
                                    >
                                        {table.name}
                                    </Button>
                                ))}
                            </div>
                        </div>
                    </div>
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setTableDialogOpen(false)}>
                            Fermer
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
            <Dialog
                open={paymentDialogOpen}
                onOpenChange={setPaymentDialogOpen}
            >
                <DialogContent className="max-w-md">
                    <DialogHeader>
                        <DialogTitle>Encaissement</DialogTitle>
                    </DialogHeader>

                    <div className="space-y-4 py-2">

                        {/* Total */}
                        <div className="rounded-lg bg-muted p-4 text-center">
                            <p className="text-sm text-muted-foreground">
                                Total à payer
                            </p>

                            <p className="text-2xl font-bold text-primary">
                                {formatPrice(currentTotal, profile.currency)}
                            </p>
                        </div>

                        {/* Mode de paiement */}
                        <div>
                            <Label className="mb-2 block">
                                Mode de paiement
                            </Label>

                            <div className="grid grid-cols-3 gap-2">
                                {paymentMethods.map((method) => (
                                    <button
                                        key={method.id}
                                        type="button"
                                        onClick={() => {
                                            setPaymentMethod(method.id)
                                            if (method.id !== 'CASH') {
                                                setReceivedAmount(
                                                    String(currentTotal)
                                                )
                                            } else {
                                                setReceivedAmount('')
                                            }
                                        }}
                                        className={cn(
                                            'h-11 rounded-lg border text-sm font-medium transition-colors',
                                            paymentMethod === method.id
                                                ? 'bg-primary text-primary-foreground border-primary'
                                                : 'hover:bg-muted'
                                        )}
                                    >
                                        {method.label}
                                    </button>
                                ))}
                            </div>
                        </div>

                        {/* Espèces */}
                        {paymentMethod === 'CASH' && (
                            <div className="space-y-2">
                                <Label>Montant reçu</Label>

                                <Input
                                    type="number"
                                    min={currentTotal}
                                    value={receivedAmount}
                                    onChange={(e) =>
                                        setReceivedAmount(e.target.value)
                                    }
                                    placeholder={String(currentTotal)}
                                    className="h-12 text-lg"
                                />

                                <div className="flex justify-between text-sm">
                                    <span className="text-muted-foreground">
                                        Rendu
                                    </span>

                                    <span className="font-bold">
                                        {formatPrice(change, profile.currency)}
                                    </span>
                                </div>
                            </div>
                        )}

                        {/* Résumé */}
                        <div className="border-t pt-3 flex justify-between">
                            <span className="font-medium">
                                Total
                            </span>

                            <span className="font-bold text-primary">
                                {formatPrice(currentTotal, profile.currency)}
                            </span>
                        </div>
                    </div>

                    {!online && <p role="alert" className="text-sm text-destructive">Hors connexion : l’encaissement reprendra au retour d’Internet.</p>}

                    <DialogFooter className="gap-2 sm:gap-2">
                        <Button
                            variant="outline"
                            onClick={() => setPaymentDialogOpen(false)}
                            disabled={submitting}
                        >
                            Annuler
                        </Button>

                        <Button
                            className="flex-1"
                            disabled={!online || !canPay || submitting}
                            onClick={() => startSale(paymentMethod)}
                        >
                            <CreditCard className="mr-2 h-4 w-4" />

                            {submitting
                                ? 'Encaissement...'
                                : 'Confirmer l’encaissement'}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
            <CashOutDialog
                open={cashOutOpen}
                onOpenChange={setCashOutOpen}
                restaurantId={profile.restaurantId}
                profileId={profile.id}
                currency={profile.currency}
                online={online}
            />
            <CustomerDisplayDialog open={displayDialogOpen} onOpenChange={setDisplayDialogOpen} />
        </div>
    )
}
