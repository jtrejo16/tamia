import { asc, eq } from "drizzle-orm";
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

/** Todo el catalogo del negocio (sin el contenido de las fotos). Sirve al panel y al agente. */
export async function loadCatalog(tx: Tx): Promise<CatalogProduct[]> {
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
      .map((v) => ({ id: v.id, values: v.optionValues, label: variantLabel(v.optionValues), sku: v.sku, priceCents: v.priceCents, stock: v.stock, active: v.active })),
    images: images.filter((i) => i.productId === p.id).map((i) => ({ id: i.id, variantId: i.variantId, bytes: i.bytes })),
  }));
}


/** El contenido de una foto del catalogo (para enviarla por el canal). Debe llamarse dentro de withTenant. */
export async function loadProductImageData(tx: Tx, imageId: string): Promise<{ mimeType: string; data: Buffer } | null> {
  const [img] = await tx.select({ mimeType: storeProductImages.mimeType, data: storeProductImages.data }).from(storeProductImages).where(eq(storeProductImages.id, imageId));
  return img ? { mimeType: img.mimeType, data: Buffer.from(img.data, "base64") } : null;
}
