'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { useOrderStore } from '@/stores/order-store'
import { useCustomerDisplayStore } from '@/stores/customer-display-store'
import { useConnectionStore, watchConnection } from '@/stores/connection-store'
import { addOfflineOrder, addOpenOrder, OfflineSaleError, saveRegister } from '@/lib/offline/db'
import { cartSaved } from '@/lib/offline/cart'
import { fetchOrders } from '@/lib/offline/orders'
import { offlineSaleAdded } from '@/lib/offline/sync'
import { useKeptCart } from '@/lib/offline/use-kept-cart'
import { useOfflineSales } from '@/lib/offline/use-offline-sales'
import { useTerminal } from '@/lib/offline/use-terminal'
import { publishCustomerDisplay } from '@/lib/customer-display/publish'
import { reloadWhenBack } from '@/lib/pwa/reload-when-back'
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
import { cartAmounts, discountLimit } from '@/lib/discount'
import { formatPrice } from '@/lib/formatters'
import { PAYMENT_METHOD, ORDER_TYPE } from '@/lib/constants'
import type { PaymentMethod } from '@/lib/constants'
import type { PosProps, RestaurantTable, Submission } from '@/types'
import { createOrder } from '@/lib/services/orders'
import { isSaleRefusal, isUncertain, saleErrorMessage } from '@/lib/services/sale-rpc'
import type { SaleReceipt } from '@/lib/services/sale-rpc'
import { PosHeader } from '@/components/pos/pos-header'
import { CustomerDisplayDialog } from '@/components/pos/customer-display-dialog'
import { DiscountRow } from '@/components/pos/discount-dialog'
import { PaymentDialog } from '@/components/pos/payment-dialog'
import { QuantityButton } from '@/components/pos/quantity-dialog'
import { OfflineBanner } from '@/components/pos/connection-status'
import { ProductImage } from '@/components/pos/product-image'
import { CategoryNavigation } from '@/components/pos/category-navigation'
import { printKitchenTicket, printReceipt } from '@/lib/printing/qz'
import { openTicket } from '@/lib/printing/ticket'
import type { TicketRef } from '@/lib/printing/ticket'
import './pos.css'

const PRINT_TIMEOUT_MS = 15_000

/**
 * `offline` : caisse rouverte sans Internet depuis la copie locale. Elle vend aux prix de cette
 * copie et laisse la place à la vraie page dès le retour d'Internet.
 */
export function PosClient({ categories, products, tables, profile, offline = false }: PosProps & { offline?: boolean }) {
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
        discount,
        submission,
        setOrderType,
        setTable,
        addItem,
        updateQuantity,
        removeItem,
        setNote,
        setDiscount,
        setSubmission,
        clearOrder,
    } = useOrderStore()
    const { showPayment, hidePayment, order: orderBeingPaid } = useCustomerDisplayStore()
    const [cashOutOpen, setCashOutOpen] = useState(false)
    const [displayDialogOpen, setDisplayDialogOpen] = useState(false)
    const [paymentDialogOpen, setPaymentDialogOpen] = useState(false)
    /** Vrai tant que la réponse du serveur est attendue. */
    const [submitting, setSubmitting] = useState(false)
    const [printing, setPrinting] = useState(false)
    const router = useRouter()

    const connected = useConnectionStore((state) => state.online)
    const online = connected && !offline

    const showOrders = useCallback(() => { setPanel('orders'); setMobileTab('order') }, [])
    const showCart = useCallback(() => { setPanel('cart'); setMobileTab('order') }, [])
    const cartReady = useKeptCart({ profileId: profile.id, products, tables, onInterrupted: showCart })
    const terminal = useTerminal(profile.restaurantId, online)
    useOfflineSales(profile, online)
    // La base refuse aussi l'encaissement à un serveur ; ici on évite de le lui proposer.
    const canCash = profile.role !== 'WAITER'

    useEffect(() => publishCustomerDisplay(profile.restaurantId), [profile.restaurantId])
    useEffect(() => { if (!offline) return watchConnection() }, [offline])
    // Copie de quoi rouvrir la caisse sans Internet.
    useEffect(() => {
        if (offline) return
        saveRegister({ categories, products, tables, profile }).catch((error) => console.error('Catalogue non conservé', error))
    }, [offline, categories, products, tables, profile])
    // Garde les commandes que cette caisse pourra encaisser sans Internet.
    const terminalId = terminal?.id ?? null
    useEffect(() => {
        if (online && terminalId) fetchOrders(profile.restaurantId, terminalId).catch((error) => console.error('Commandes non conservées', error))
    }, [online, terminalId, profile.restaurantId])
    // Internet est revenu : recharger, mais jamais pendant un encaissement ou une impression.
    const busy = submitting || printing || paymentDialogOpen || orderBeingPaid !== null
    useEffect(() => { if (offline && !busy) return reloadWhenBack() }, [offline, busy])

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

    const amounts = cartAmounts({ items, discount })

    /**
     * Envoie la vente au serveur. Sans réponse, le panier reste figé et la même vente repart
     * sous le même identifiant : le serveur rend alors la commande existante, sans doublon.
     */
    const submitOrder = async (sale: Submission) => {
        const isRetry = submission !== null
        setSubmitting(true)
        // Écrit sur l'appareil avant l'envoi, pour la retrouver si la caisse se ferme entre-temps.
        setSubmission(sale)
        await cartSaved()

        let order: SaleReceipt
        try {
            order = await createOrder(createClient(), { ...sale, tableId, orderType, note, items, discount: amounts.discount, terminalId })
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

        if (sale.method === null && terminalId) {
            void addOpenOrder(cartOf(sale), {
                id: order.id, restaurant_id: profile.restaurantId, terminal_id: terminalId, order_number: order.order_number, created_at: order.created_at,
            }).catch((error) => console.error('Commande non conservée', error))
        }
        toast.success(`Commande #${order.order_number} ${sale.method ? 'encaissée' : 'envoyée'}`)
        completeSale(sale, { label: `#${order.order_number}`, createdAt: order.created_at, kept: false })
    }

    /** Sans serveur, garde la vente sur cet appareil : elle partira seule au retour d'Internet. */
    const sellOffline = async (sale: Submission) => {
        const isRetry = submission !== null
        setSubmitting(true)
        setSubmission(sale)
        await cartSaved()

        let label: string
        try {
            label = await addOfflineOrder({
                orderId: sale.orderId, restaurantId: profile.restaurantId, sellerId: profile.id, cart: cartOf(sale),
                payment: sale.method && { method: sale.method, received: sale.received ?? amounts.total },
            })
        } catch (error: unknown) {
            console.error(error)
            toast.error(error instanceof OfflineSaleError ? error.message : 'Vente non enregistrée : cet appareil n’arrive pas à la garder. Attendez le retour d’Internet.', { duration: 15_000 })
            if (!isRetry) setSubmission(null)
            setPaymentDialogOpen(false)
            setSubmitting(false)
            return
        }
        void offlineSaleAdded(profile.restaurantId)

        toast.success(`Commande ${label} ${sale.method ? 'encaissée' : 'gardée'} hors connexion`)
        completeSale(sale, { label, createdAt: new Date().toISOString(), kept: true })
    }

    const cartOf = (submission: Submission) => ({ orderType, tableId, tableName, items, note, discount, submission })

    /** Vente enregistrée, sur le serveur ou sur cet appareil : libère la caisse, puis imprime le ticket. */
    const completeSale = (sale: Submission, { label, createdAt, kept }: { label: string; createdAt: string; kept: boolean }) => {
        const { total } = amounts
        const received = sale.method === PAYMENT_METHOD.CASH ? sale.received ?? total : total
        const change = received - total
        if (sale.method) showPayment({ total, received, change })
        // Avant l'impression : une caisse fermée entre-temps ne doit pas retrouver un panier déjà vendu.
        clearOrder()
        setPaymentDialogOpen(false)
        setSubmitting(false)
        showOrders()

        const ticket = {
            restaurantName: profile.restaurantName, orderLabel: label,
            tableLabel: orderType === ORDER_TYPE.TAKEAWAY ? 'À emporter' : tableName || 'Table', createdAt, note,
        }
        if (sale.method) {
            const { method } = sale
            void printTicket({ kind: 'receipt', orderId: sale.orderId, kept }, label, () => printReceipt(profile.receiptPrinterName, {
                ...ticket, items: items.map(item => ({ name: item.productName, quantity: item.quantity, unitPrice: item.unitPrice, total: item.unitPrice * item.quantity, note: item.note })),
                currency: profile.currency, ...amounts, paymentMethod: method, receivedAmount: received, changeAmount: change,
                openDrawer: profile.cashDrawer && method === PAYMENT_METHOD.CASH,
            }))
        } else {
            void printTicket({ kind: 'kitchen', orderId: sale.orderId, kept }, label, () =>
                printKitchenTicket(profile.kitchenPrinterName, { ...ticket, items: items.map(item => ({ name: item.productName, quantity: item.quantity, note: item.note })) }))
        }
    }

    /** Imprime avec QZ Tray ou, à défaut, avec le navigateur. */
    const printTicket = async (ticket: TicketRef, label: string, print: () => Promise<void>) => {
        const name = ticket.kind === 'receipt' ? 'client' : 'cuisine'
        // Toujours proposé : le navigateur peut bloquer une fenêtre qui s'ouvre sans appui.
        const action = { label: 'Ouvrir le ticket', onClick: () => openTicket(ticket) }
        setPrinting(true)
        // Une imprimante muette ne doit ni retenir la caisse, ni laisser croire que le ticket est sorti.
        const giveUp = setTimeout(() => {
            setPrinting(false)
            toast.warning(`L’imprimante ne répond pas. Vérifiez le ticket ${name} de la commande ${label}.`, { duration: 15_000, action })
        }, PRINT_TIMEOUT_MS)
        try {
            await print()
            toast.success(`Ticket ${name} envoyé à l’imprimante`)
        } catch (error: unknown) {
            console.error(error)
            toast.error(`Commande ${label} enregistrée, mais son ticket ${name} n’est pas parti à l’imprimante.`, {
                description: error instanceof Error ? error.message : undefined, duration: 15_000, action,
            })
            openTicket(ticket)
        } finally {
            clearTimeout(giveUp)
            setPrinting(false)
        }
    }

    /** Nouvelle vente (`method` nul : cuisine). Un double appui ne crée pas deux identifiants. */
    const startSale = (method: PaymentMethod | null, received: number | null = null) => {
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
        const sale = { orderId: crypto.randomUUID(), method, received }
        void (online ? submitOrder(sale) : sellOffline(sale))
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
                        mobileTab === 'products' ? 'flex' : 'hidden lg:flex',
                        orderBeingPaid && 'lg:hidden xl:flex'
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
                        // Encaisser une commande en attente demande deux colonnes : le pavé reste visible sans défiler.
                        orderBeingPaid ? 'w-full lg:w-auto lg:flex-1 xl:w-[40rem] xl:flex-none' : 'w-full lg:w-80',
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
                            maxDiscount={discountLimit(profile)}
                            cashDrawer={profile.cashDrawer}
                            canCash={canCash}
                            sellerId={profile.id}
                            terminalId={terminalId}
                            online={online}
                            onPrint={printTicket}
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
                                        size="touch"
                                        className="lg:hidden"
                                        onClick={() => setMobileTab('products')}
                                    >
                                        <LayoutGrid className="h-4 w-4 mr-1" />
                                        Produits
                                    </Button>
                                </div>
                                <Button
                                    variant="outline"
                                    className="h-11 w-full justify-start"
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
                                                        className="-mt-2 -mr-2 h-11 w-11 shrink-0 text-destructive"
                                                        aria-label={`Retirer ${item.productName}`}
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
                                                            className="h-11 w-11"
                                                            aria-label="Un de moins"
                                                            onClick={() =>
                                                                updateQuantity(item.productId, item.quantity - 1)
                                                            }
                                                        >
                                                            <Minus className="h-3.5 w-3.5" />
                                                        </Button>
                                                        <QuantityButton name={item.productName} quantity={item.quantity} onChange={(quantity) => updateQuantity(item.productId, quantity)} />
                                                        <Button
                                                            variant="outline"
                                                            size="icon"
                                                            className="h-11 w-11"
                                                            aria-label="Un de plus"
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
                                {items.length > 0 && <DiscountRow subtotal={amounts.subtotal} amount={amounts.discount} limit={discountLimit(profile)} currency={profile.currency} disabled={!!submission} onChange={setDiscount} />}
                                <div className="flex items-center justify-between">
                                    <span className="font-medium">Total</span>
                                    <span className="text-xl font-bold text-primary">
                                        {formatPrice(amounts.total, profile.currency)}
                                    </span>
                                </div>
                                {submission && !submitting ? (
                                    <div role="alert" className="space-y-3 rounded-lg border border-amber-300 bg-amber-100 p-3 text-sm text-amber-950">
                                        <p>
                                            <strong>Réponse du serveur non reçue.</strong> Cette commande est peut-être déjà enregistrée.
                                            Vérifiez-la avant de continuer : elle ne sera pas comptée deux fois.
                                        </p>
                                        {online ? (
                                            <Button className="h-12 w-full font-semibold" onClick={() => submitOrder(submission)}>
                                                Vérifier la commande
                                            </Button>
                                        ) : (
                                            <Button className="h-12 w-full font-semibold" onClick={() => sellOffline(submission)}>
                                                Continuer hors connexion
                                            </Button>
                                        )}
                                    </div>
                                ) : (
                                    <div className={cn('grid gap-2', canCash && 'grid-cols-2')}>
                                        <Button
                                            className="h-12 text-sm font-semibold"
                                            disabled={items.length === 0 || submitting}
                                            onClick={() => startSale(null)}
                                        >
                                            <Send className="mr-2 h-4 w-4" />
                                            {submission && !submission.method ? 'Envoi...' : 'Cuisine'}
                                        </Button>

                                        {canCash && (
                                            <Button
                                                variant="default"
                                                className="h-12 text-sm font-semibold"
                                                disabled={items.length === 0 || submitting}
                                                onClick={() => setPaymentDialogOpen(true)}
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
                        <Button variant="outline" className="h-11" onClick={() => setTableDialogOpen(false)}>
                            Fermer
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
            <PaymentDialog open={paymentDialogOpen} onOpenChange={setPaymentDialogOpen} amounts={amounts} currency={profile.currency}
                enabledMethods={profile.enabledPaymentMethods} online={online} submitting={submitting} onConfirm={startSale} />
            <CashOutDialog
                open={cashOutOpen}
                onOpenChange={setCashOutOpen}
                restaurantId={profile.restaurantId}
                profileId={profile.id}
                currency={profile.currency}
                drawerPrinter={profile.cashDrawer ? profile.receiptPrinterName : null}
                online={online}
            />
            <CustomerDisplayDialog open={displayDialogOpen} onOpenChange={setDisplayDialogOpen} />
        </div>
    )
}
