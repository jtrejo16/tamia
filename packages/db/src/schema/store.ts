import { boolean, check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { pk, tenantRef, timestamps } from "./core";

/**
 * Modulo "tienda" (ventas en linea): el catalogo. Precios en centavos de peso mexicano (MXN).
 *
 * Producto → Variantes. Un producto define sus OPCIONES (por ejemplo ["Talla", "Color"]) y cada variante es una
 * combinacion de valores en ese mismo orden (["M", "Rojo"]) con sus propias existencias y, si quiere, su propio precio.
 * Un producto sin opciones tiene UNA sola variante con valores vacios: asi las existencias viven siempre en la variante.
 */

export const storeProducts = pgTable(
  "store_products",
  {
    id: pk(),
    tenantId: tenantRef(),
    name: text("name").notNull(),
    description: text("description"),
    /** Agrupa el catalogo ("Playeras", "Accesorios"). Texto libre; null = sin categoria. */
    category: text("category"),
    /** Precio base en centavos. Una variante puede tener el suyo. */
    priceCents: integer("price_cents").notNull(),
    /** Nombres de las opciones, en orden: ["Talla", "Color"]. Vacio = producto sin variantes. */
    optionNames: text("option_names").array().notNull().default(sql`'{}'::text[]`),
    /** false = oculto: el asistente no lo ofrece, pero sigue en el catalogo. */
    active: boolean("active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("store_products_tenant_name_uq").on(t.tenantId, sql`lower(${t.name})`),
    index("store_products_tenant_category_idx").on(t.tenantId, t.category),
    check("store_products_price_nonneg", sql`${t.priceCents} >= 0`),
    check("store_products_options_max", sql`cardinality(${t.optionNames}) <= 3`),
  ],
);

export const storeVariants = pgTable(
  "store_variants",
  {
    id: pk(),
    tenantId: tenantRef(),
    productId: uuid("product_id")
      .notNull()
      .references(() => storeProducts.id, { onDelete: "cascade" }),
    /** Valores de las opciones del producto, en el mismo orden: ["M", "Rojo"]. Vacio en productos sin variantes. */
    optionValues: text("option_values").array().notNull().default(sql`'{}'::text[]`),
    sku: text("sku"),
    /** Precio propio en centavos; null = el del producto. */
    priceCents: integer("price_cents"),
    /** Piezas disponibles; null = no se lleva inventario (siempre disponible). */
    stock: integer("stock"),
    /** false = no se vende esta combinacion (aunque haya piezas). */
    active: boolean("active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("store_variants_product_values_uq").on(t.productId, t.optionValues),
    index("store_variants_tenant_product_idx").on(t.tenantId, t.productId),
    check("store_variants_price_nonneg", sql`${t.priceCents} is null or ${t.priceCents} >= 0`),
    check("store_variants_stock_nonneg", sql`${t.stock} is null or ${t.stock} >= 0`),
  ],
);

/**
 * Fotos de un producto (JPEG o PNG, que es lo que acepta WhatsApp). Se guardan en base64, ya reducidas en el navegador.
 * `variantId` liga la foto a una variante (por ejemplo el color rojo); null = foto general del producto.
 */
export const storeProductImages = pgTable(
  "store_product_images",
  {
    id: pk(),
    tenantId: tenantRef(),
    productId: uuid("product_id")
      .notNull()
      .references(() => storeProducts.id, { onDelete: "cascade" }),
    variantId: uuid("variant_id").references(() => storeVariants.id, { onDelete: "set null" }),
    /** image/jpeg | image/png */
    mimeType: text("mime_type").notNull(),
    /** Contenido en base64 (sin el prefijo data:). */
    data: text("data").notNull(),
    bytes: integer("bytes").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("store_product_images_product_idx").on(t.tenantId, t.productId, t.sortOrder),
    check("store_product_images_mime_valid", sql`${t.mimeType} in ('image/jpeg', 'image/png')`),
  ],
);
