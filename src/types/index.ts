import type { OrderStatus, OrderType, PaymentMethod, PaymentStatus } from '@/lib/constants'

export interface Restaurant { id?: string; name: string; currency: string; kitchen_printer_name?: string | null; receipt_printer_name?: string | null; enabled_payment_methods?: PaymentMethod[] | null; cashier_discount_limit?: number; cash_drawer?: boolean }
export interface RestaurantTable { id: string; name: string }
export interface Category { id: string; name: string }
export interface Product { id: string; name: string; description: string | null; price: number; image_url: string | null; category_id: string }
export type UserRole = 'OWNER' | 'CASHIER' | 'WAITER'
export interface PosProfile { id: string; fullName: string; restaurantId: string; restaurantName: string; currency: string; kitchenPrinterName: string | null; receiptPrinterName: string | null; enabledPaymentMethods: PaymentMethod[]; cashierDiscountLimit: number; cashDrawer: boolean; role: UserRole }
export interface CartItem { productId: string; productName: string; unitPrice: number; quantity: number; note?: string }
/** Vente envoyée au serveur (`method` nul : commande pour la cuisine). Son identifiant ressert à chaque nouvel essai. */
export interface Submission { orderId: string; method: PaymentMethod | null; received: number | null }
export interface OrderItem { id?: string; product_name: string; quantity: number; unit_price?: number; price?: number; total?: number; note?: string | null }
export interface Payment { id?: string; method: PaymentMethod | string; amount: number; status?: PaymentStatus | string; received_amount?: number | null; change_amount?: number | null; created_at?: string }
export interface DashboardPayment { id: string; method: PaymentMethod | string; amount: number; created_at: string }
export interface DashboardCashOut { id: string; amount: number; created_at: string }
export interface Order {
    id: string; order_number: number; status: OrderStatus | string; order_type: OrderType | string; total: number
    subtotal?: number; discount?: number; note?: string | null; created_at: string; restaurant_id?: string; table_id?: string | null
    restaurant_tables?: { name: string } | { name: string }[] | null; restaurants?: { name: string; currency?: string } | null
    order_items?: OrderItem[]; payments?: Payment[] | null; payment?: Payment | null
}
/** Commande affichée à la caisse. `order_number` est nul tant que le serveur ne l'a pas reçue. */
export interface PosOrder {
    id: string; restaurant_id: string; terminal_id: string | null; order_number: number | null; offline_number?: string | null
    status: OrderStatus | string; order_type: OrderType | string; table_id: string | null; note: string | null
    subtotal: number; discount: number; total: number; created_at: string
    restaurant_tables: { name: string } | null; order_items: OrderItem[]
    /** Absents d'une commande gardée sur cet appareil. */
    payments?: Payment[]
}
export interface PosProps { categories: Category[]; products: Product[]; tables: RestaurantTable[]; profile: PosProfile }
