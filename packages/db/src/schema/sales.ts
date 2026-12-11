import { bytea, pk, tenantRef, timestamps } from "./core";
import { boolean, doublePrecision, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { contacts, conversations } from "./channels";
import { contactAddresses } from "./addresses";
import { storeProducts, storeVariants } from "./store";

/**
 * Ventas de la tienda en linea: la cuenta de Mercado Pago del negocio, sus reglas de envio y los pedidos con liga de pago.
 * El dinero nunca pasa por Jovia: la liga es de la cuenta de Mercado Pago del propio negocio (conectada con OAuth).
 */

/** Cuenta de Mercado Pago del negocio. Los tokens van CIFRADOS (AES-256-GCM, ligados al negocio). */
export const paymentConnections = pgTable("payment_connections", {
  id: pk(),
  tenantId: tenantRef().unique(),
  provider: text("provider").notNull().default("mercadopago"),
  /** user_id de Mercado Pago: los pagos que se acepten deben ser de esta cuenta. */
  accountId: text("account_id").notNull(),
  /** Nombre o correo de la cuenta, para mostrarlo en Ajustes. */
  accountLabel: text("account_label"),
  accessTokenEnc: bytea("access_token_enc").notNull(),
  refreshTokenEnc: bytea("refresh_token_enc"),
  /** Vencimiento del token de acceso (Mercado Pago: 180 dias); se renueva antes. */
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  liveMode: boolean("live_mode").notNull().default(true),
  /** active | error (se revoco el permiso o fallo la renovacion: hay que reconectar). */
  status: text("status").notNull().default("active"),
  lastError: text("last_error"),
  ...timestamps,
});

/** Reglas de venta de la tienda (una fila por negocio). */
export const storeSettings = pgTable("store_settings", {
  id: pk(),
  tenantId: tenantRef().unique(),
  /** Costo de envio fijo en centavos (0 = gratis). */
  shippingFeeCents: integer("shipping_fee_cents").notNull().default(0),
  /** Envio gratis a partir de este subtotal (centavos). null = nunca. */
  freeShippingFromCents: integer("free_shipping_from_cents"),
  /** Horas que vale la liga de pago. */
  paymentLinkHours: integer("payment_link_hours").notNull().default(48),
  /** Horas despues de armar el pedido para recordarle el pago UNA vez al cliente (0 = no recordar). */
  paymentReminderHours: integer("payment_reminder_hours").notNull().default(3),
  ...timestamps,
});

export type StoreOrderStatus = "awaiting_payment" | "paid" | "shipped" | "delivered" | "cancelled";

export const storeOrders = pgTable(
  "store_orders",
  {
    id: pk(),
    tenantId: tenantRef(),
    /** Numero corto y consecutivo por negocio: "Pedido #12". */
    number: integer("number").notNull(),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => contacts.id),
    conversationId: uuid("conversation_id").references(() => conversations.id, { onDelete: "set null" }),
    channel: text("channel").notNull(),
    status: text("status").$type<StoreOrderStatus>().notNull().default("awaiting_payment"),
    /** Datos al momento de comprar (el contacto o su direccion pueden cambiar despues). */
    customerName: text("customer_name").notNull(),
    customerPhone: text("customer_phone"),
    addressId: uuid("address_id").references(() => contactAddresses.id, { onDelete: "set null" }),
    shippingAddress: text("shipping_address").notNull(),
    latitude: doublePrecision("latitude"),
    longitude: doublePrecision("longitude"),
    notes: text("notes"),
    subtotalCents: integer("subtotal_cents").notNull(),
    shippingCents: integer("shipping_cents").notNull().default(0),
    totalCents: integer("total_cents").notNull(),
    /** mercadopago | manual (lo marco pagado una persona: transferencia, efectivo...). */
    paymentProvider: text("payment_provider"),
    paymentPreferenceId: text("payment_preference_id"),
    paymentUrl: text("payment_url"),
    /** Vencimiento de la liga de pago. */
    paymentExpiresAt: timestamp("payment_expires_at", { withTimezone: true }),
    paymentId: text("payment_id"),
    /** Ultimo estado que reporto Mercado Pago (approved, rejected, pending, in_process...). */
    paymentStatus: text("payment_status"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    /** Algunas variantes no tenian piezas suficientes al pagarse: el equipo debe revisar. */
    stockShortage: boolean("stock_shortage").notNull().default(false),
    shippedAt: timestamp("shipped_at", { withTimezone: true }),
    /** Seguimiento del envio: paqueteria, numero de guia y liga para rastrearlo (todo opcional). */
    carrier: text("carrier"),
    trackingNumber: text("tracking_number"),
    trackingUrl: text("tracking_url"),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelReason: text("cancel_reason"),
    /** Huella del carrito: evita crear dos veces el mismo pedido si se repite la confirmacion. */
    idempotencyKey: text("idempotency_key"),
    /** Aviso al equipo de un pedido PAGADO. */
    paymentRemindedAt: timestamp("payment_reminded_at", { withTimezone: true }),
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
    notifyAttempts: integer("notify_attempts").notNull().default(0),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("store_orders_number_uq").on(t.tenantId, t.number),
    index("store_orders_status_idx").on(t.tenantId, t.status, t.createdAt),
    index("store_orders_contact_idx").on(t.tenantId, t.contactId),
  ],
);

export const storeOrderItems = pgTable(
  "store_order_items",
  {
    id: pk(),
    tenantId: tenantRef(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => storeOrders.id, { onDelete: "cascade" }),
    productId: uuid("product_id").references(() => storeProducts.id, { onDelete: "set null" }),
    variantId: uuid("variant_id").references(() => storeVariants.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    /** "Negro / M"; vacio si el producto no tiene opciones. */
    variantLabel: text("variant_label").notNull().default(""),
    sku: text("sku"),
    unitPriceCents: integer("unit_price_cents").notNull(),
    quantity: integer("quantity").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [index("store_order_items_order_idx").on(t.orderId)],
);
