import { asc, eq, sql } from "drizzle-orm";
import type { Tx } from "./client";
import { storeProductImages, storeProducts, storeVariants } from "./schema/store";

/** Catalogo de la tienda en linea (modulo "tienda"), tal como lo leen el panel y el agente. */

export interface CatalogVariant {
  id: string;
  values: string[];
  /** "M / Rojo"; "" en productos sin variantes. */
  label: string;
  sku: string | null;
  /** Precio propio (null = el del producto). */
  priceCents: number | null;
  stock: number | null;
  /** Piezas apartadas por pedidos que esperan pago con la liga vigente. Se descuentan de lo que se ofrece, no de las existencias. */
  reserved?: number;
  active: boolean;
}

export interface CatalogImage {
  id: string;
  variantId: string | null;
  bytes: number;
}

export interface CatalogProduct {
  id: string;
  name: string;
  description: string | null;
  category: string | null;
  priceCents: number;
  optionNames: string[];
  active: boolean;
  variants: CatalogVariant[];
  images: CatalogImage[];
}

export const variantLabel = (values: readonly string[]): string => values.join(" / ");

/** Un pedido sin liga de pago (el equipo cobra aparte) aparta las piezas este tiempo. */
const HOLD_WITHOUT_LINK = "1 day";

/**
 * Piezas APARTADAS por variante: las de pedidos que esperan pago y cuya liga sigue vigente. No se guardan: al vencer la liga, cancelar
 * o pagar el pedido, dejan de contar solas (al pagar se descuentan de las existencias). Sirve para no ofrecer lo que alguien ya va a pagar.
 */
export async function heldStock(tx: Tx, now: Date): Promise<Map<string, number>> {
  const rows = (await tx.execute(sql`
    select i.variant_id as id, sum(i.quantity)::int as qty
    from store_order_items i join store_orders o on o.id = i.order_id
    where o.status = 'awaiting_payment' and i.variant_id is not null
      and coalesce(o.payment_expires_at, o.created_at + interval '${sql.raw(HOLD_WITHOUT_LINK)}') > ${now.toISOString()}::timestamptz
    group by i.variant_id`)) as unknown as Array<{ id: string; qty: number }>;
  return new Map(rows.map((r) => [r.id, Number(r.qty)]));
}

/** Piezas que se pueden ofrecer: existencias menos las apartadas. null = sin inventario (siempre hay). */
export const availableStock = (v: { stock: number | null; reserved?: number }): number | null => (v.stock === null ? null : Math.max(0, v.stock - (v.reserved ?? 0)));

/** Todo el catalogo del negocio (sin el contenido de las fotos). Sirve al panel y al agente. */
export async function loadCatalog(tx: Tx, now: Date = new Date()): Promise<CatalogProduct[]> {
  const held = await heldStock(tx, now);
  const products = await tx.select().from(storeProducts).orderBy(asc(storeProducts.sortOrder), asc(storeProducts.name));
  if (products.length === 0) return [];
  const variants = await tx.select().from(storeVariants).orderBy(asc(storeVariants.sortOrder), asc(storeVariants.createdAt));
  const images = await tx
    .select({ id: storeProductImages.id, productId: storeProductImages.productId, variantId: storeProductImages.variantId, bytes: storeProductImages.bytes })
    .from(storeProductImages)
    .orderBy(asc(storeProductImages.sortOrder), asc(storeProductImages.createdAt));
  return products.map((p) => ({
    id: p.id,
    name: p.name,
    description: p.description,
    category: p.category,
    priceCents: p.priceCents,
    optionNames: p.optionNames,
    active: p.active,
    variants: variants
      .filter((v) => v.productId === p.id)
      .map((v) => ({ id: v.id, values: v.optionValues, label: variantLabel(v.optionValues), sku: v.sku, priceCents: v.priceCents, stock: v.stock, reserved: held.get(v.id) ?? 0, active: v.active })),
    images: images.filter((i) => i.productId === p.id).map((i) => ({ id: i.id, variantId: i.variantId, bytes: i.bytes })),
  }));
}


/** El contenido de una foto del catalogo (para enviarla por el canal). Debe llamarse dentro de withTenant. */
export async function loadProductImageData(tx: Tx, imageId: string): Promise<{ mimeType: string; data: Buffer } | null> {
  const [img] = await tx.select({ mimeType: storeProductImages.mimeType, data: storeProductImages.data }).from(storeProductImages).where(eq(storeProductImages.id, imageId));
  return img ? { mimeType: img.mimeType, data: Buffer.from(img.data, "base64") } : null;
}
