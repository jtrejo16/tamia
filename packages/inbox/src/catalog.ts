import { auditLog, loadCatalog, storeProductImages, storeProducts, storeVariants, tenants, variantLabel, withTenant, type CatalogProduct, type Database, type Tx } from "@empleado/db";
import { hasModule, modulesFor } from "@empleado/shared";
import { and, eq, inArray, notInArray, sql } from "drizzle-orm";
import { parsePriceToCents } from "./csv";
import { can, fail, type Failure, type PanelContext, type Success } from "./types";

/**
 * Catalogo de la tienda en linea (modulo "tienda"): productos, variantes (talla, color...) con existencias, y fotos.
 * Verlo lo puede cualquier rol; cambiarlo, el dueno y la recepcion. Solo funciona en negocios con el modulo encendido.
 * Los precios entran en pesos (numero o texto como "$349.90") y se guardan en centavos.
 */

export const MAX_OPTIONS = 3;
export const MAX_VARIANTS = 100;
export const MAX_IMAGES_PER_PRODUCT = 6;
/** Base64 de una foto ya reducida en el navegador (~525 KB de imagen). */
export const IMAGE_MAX_CHARS = 700_000;
const IMAGE_RE = /^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/]+={0,2})$/;

export type CatalogError = "forbidden" | "module_off" | "not_found" | "duplicate" | "too_many_images" | "invalid_image" | "image_too_large";
export type CatalogInvalid = Failure<"invalid"> & { details: string[] };
export type CatalogFail = Failure<CatalogError> | CatalogInvalid;

const invalid = (...details: string[]): CatalogInvalid => ({ ok: false, error: "invalid", details });
const scope = (ctx: PanelContext) => ({ tenantId: ctx.tenantId, userId: ctx.userId });
const pgCode = (e: unknown): string | undefined => (e as { code?: string; cause?: { code?: string } })?.cause?.code ?? (e as { code?: string })?.code;
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** Permiso y modulo, dentro de la misma transaccion. */
async function gate(tx: Tx, ctx: PanelContext, write: boolean): Promise<Failure<"forbidden" | "module_off"> | null> {
  if (write && !can(ctx.role, "manage_appointments")) return fail("forbidden");
  const [t] = await tx.select({ vertical: tenants.vertical, profile: tenants.profile }).from(tenants).where(eq(tenants.id, ctx.tenantId));
  if (!t || !hasModule(modulesFor(t.vertical, t.profile?.modules), "tienda")) return fail("module_off");
  return null;
}

async function audit(tx: Tx, ctx: PanelContext, action: string, entityId: string | null, diff: Record<string, unknown>) {
  await tx.insert(auditLog).values({ tenantId: ctx.tenantId, userId: ctx.userId, action: `catalog.${action}`, entity: "store_product", entityId, diff });
}

/** Pesos (numero o texto) a centavos; null si no es un precio valido. */
export function toCents(price: unknown): number | null {
  if (typeof price === "number") {
    if (!Number.isFinite(price) || price < 0 || price > 1_000_000) return null;
    return Math.round(price * 100);
  }
  return typeof price === "string" ? parsePriceToCents(price) : null;
}

// --------------------------------------------------------------------------------------------- leer

export async function getCatalog(db: Database, ctx: PanelContext): Promise<Success<{ products: CatalogProduct[] }> | Failure<"module_off">> {
  return withTenant(db, scope(ctx), async (tx) => {
    if (await gate(tx, ctx, false)) return fail("module_off" as const);
    return { ok: true as const, products: await loadCatalog(tx) };
  });
}

/** Una foto, para mostrarla en el panel. */
export async function getProductImage(db: Database, ctx: PanelContext, imageId: string): Promise<Success<{ mimeType: string; data: Buffer }> | Failure<"not_found">> {
  return withTenant(db, scope(ctx), async (tx) => {
    const [img] = await tx.select({ mimeType: storeProductImages.mimeType, data: storeProductImages.data }).from(storeProductImages).where(eq(storeProductImages.id, imageId));
    if (!img) return fail("not_found" as const);
    return { ok: true as const, mimeType: img.mimeType, data: Buffer.from(img.data, "base64") };
  });
}

// ------------------------------------------------------------------------------------- productos

export interface VariantInput {
  id?: unknown;
  values?: unknown;
  sku?: unknown;
  /** Pesos; vacio/null = el precio del producto. */
  price?: unknown;
  /** Piezas; vacio/null = no se lleva inventario. */
  stock?: unknown;
  active?: unknown;
}

export interface ProductInput {
  id?: string;
  name?: unknown;
  description?: unknown;
  category?: unknown;
  price?: unknown;
  active?: unknown;
  optionNames?: unknown;
  variants?: unknown;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const empty = (v: unknown) => v === undefined || v === null || (typeof v === "string" && v.trim() === "");

interface CleanVariant {
  id: string | null;
  values: string[];
  sku: string | null;
  priceCents: number | null;
  stock: number | null;
  active: boolean;
}

/** Valida lo que llega del panel. Devuelve los errores en espanol, listos para mostrarse. */
export function cleanProduct(input: ProductInput):
  | { ok: true; name: string; description: string | null; category: string | null; priceCents: number; active: boolean; optionNames: string[]; variants: CleanVariant[] }
  | CatalogInvalid {
  const errors: string[] = [];
  const name = text(input.name);
  if (!name || name.length > 120) errors.push("El nombre del producto es obligatorio (máximo 120 caracteres).");
  const description = text(input.description).slice(0, 2000) || null;
  const category = text(input.category).slice(0, 60) || null;
  const priceCents = toCents(input.price);
  if (priceCents === null) errors.push("El precio no es válido. Escríbelo en pesos, por ejemplo 349 o 349.90.");

  const rawOptions = Array.isArray(input.optionNames) ? input.optionNames.map(text).filter(Boolean) : [];
  if (rawOptions.length > MAX_OPTIONS) errors.push(`Máximo ${MAX_OPTIONS} opciones por producto (por ejemplo talla, color y material).`);
  const optionNames = rawOptions.slice(0, MAX_OPTIONS).map((o) => o.slice(0, 30));
  if (new Set(optionNames.map((o) => o.toLowerCase())).size !== optionNames.length) errors.push("Hay opciones repetidas.");

  const rawVariants = Array.isArray(input.variants) ? (input.variants as VariantInput[]) : [];
  if (rawVariants.length > MAX_VARIANTS) errors.push(`Máximo ${MAX_VARIANTS} variantes por producto.`);
  const variants: CleanVariant[] = [];
  const seen = new Set<string>();
  for (const [i, v] of rawVariants.slice(0, MAX_VARIANTS).entries()) {
    const values = Array.isArray(v?.values) ? v.values.map(text).map((s) => s.slice(0, 40)) : [];
    const n = i + 1;
    if (values.length !== optionNames.length || values.some((s) => !s)) {
      errors.push(optionNames.length ? `A la variante ${n} le falta ${optionNames.join(" o ")}.` : "Un producto sin opciones lleva una sola variante.");
      continue;
    }
    const key = values.map((s) => s.toLowerCase()).join("\u0000");
    if (seen.has(key)) {
      errors.push(`La variante «${variantLabel(values)}» está repetida.`);
      continue;
    }
    seen.add(key);
    const price = empty(v.price) ? null : toCents(v.price);
    if (!empty(v.price) && price === null) errors.push(`El precio de «${variantLabel(values) || name}» no es válido.`);
    let stock: number | null = null;
    if (!empty(v.stock)) {
      const s = typeof v.stock === "number" ? v.stock : Number(text(v.stock));
      if (!Number.isInteger(s) || s < 0 || s > 1_000_000) errors.push(`Las existencias de «${variantLabel(values) || name}» deben ser un número entero de 0 en adelante.`);
      else stock = s;
    }
    const id = typeof v.id === "string" && UUID.test(v.id) ? v.id : null;
    const sku = text(v.sku).slice(0, 60) || null;
    variants.push({ id, values, sku, priceCents: price, stock, active: v.active !== false });
  }
  // Sin opciones = una sola variante (la que guarda las existencias del producto).
  if (optionNames.length === 0) {
    if (variants.length === 0) variants.push({ id: null, values: [], sku: null, priceCents: null, stock: null, active: true });
    if (variants.length > 1) errors.push("Un producto sin opciones lleva una sola variante.");
  } else if (variants.length === 0 && errors.length === 0) {
    errors.push("Agrega al menos una variante (por ejemplo una talla).");
  }

  if (errors.length > 0) return invalid(...errors);
  return { ok: true, name, description, category, priceCents: priceCents!, active: input.active !== false, optionNames, variants };
}

/** Crea o actualiza un producto con TODAS sus variantes: las que no vengan se borran. */
export async function saveProduct(db: Database, ctx: PanelContext, input: ProductInput): Promise<Success<{ id: string }> | CatalogFail> {
  const clean = cleanProduct(input);
  if (!clean.ok) return clean;
  try {
    return await withTenant(db, scope(ctx), async (tx) => {
      const denied = await gate(tx, ctx, true);
      if (denied) return denied;
      const now = new Date();
      const fields = { name: clean.name, description: clean.description, category: clean.category, priceCents: clean.priceCents, active: clean.active, optionNames: clean.optionNames, updatedAt: now };

      let productId: string;
      // Precio base anterior: las variantes que tenian ese mismo precio escrito eran una copia (no un precio propio) y deben seguir al nuevo.
      let oldBase: number | null = null;
      if (input.id) {
        const [prev] = await tx.select({ priceCents: storeProducts.priceCents }).from(storeProducts).where(eq(storeProducts.id, input.id));
        oldBase = prev?.priceCents ?? null;
        const [row] = await tx.update(storeProducts).set(fields).where(eq(storeProducts.id, input.id)).returning({ id: storeProducts.id });
        if (!row) return fail("not_found" as const);
        productId = row.id;
      } else {
        const [{ next } = { next: 0 }] = await tx.select({ next: sql<number>`coalesce(max(${storeProducts.sortOrder}), -1) + 1` }).from(storeProducts);
        const [row] = await tx.insert(storeProducts).values({ tenantId: ctx.tenantId, ...fields, sortOrder: Number(next) }).returning({ id: storeProducts.id });
        productId = row!.id;
      }

      // Variantes: se conservan (y actualizan) las que traen id de ESTE producto; las demas se crean; las que faltan se borran.
      const existing = await tx.select({ id: storeVariants.id }).from(storeVariants).where(eq(storeVariants.productId, productId));
      const mine = new Set(existing.map((v) => v.id));
      const keep = clean.variants.map((v) => v.id).filter((id): id is string => id !== null && mine.has(id));
      await tx
        .delete(storeVariants)
        .where(keep.length ? and(eq(storeVariants.productId, productId), notInArray(storeVariants.id, keep)) : eq(storeVariants.productId, productId));
      // Primero se apartan los valores de las que se conservan, para que reordenar o renombrar no choque con el indice unico.
      if (keep.length) {
        await tx
          .update(storeVariants)
          .set({ optionValues: sql`array[${storeVariants.id}::text]` })
          .where(inArray(storeVariants.id, keep));
      }
      for (const [i, v] of clean.variants.entries()) {
        const inherited = oldBase !== null && oldBase !== clean.priceCents && v.priceCents === oldBase;
        const row = { optionValues: v.values, sku: v.sku, priceCents: inherited ? null : v.priceCents, stock: v.stock, active: v.active, sortOrder: i, updatedAt: now };
        if (v.id && mine.has(v.id)) await tx.update(storeVariants).set(row).where(eq(storeVariants.id, v.id));
        else await tx.insert(storeVariants).values({ tenantId: ctx.tenantId, productId, ...row });
      }

      await audit(tx, ctx, input.id ? "product.updated" : "product.created", productId, { name: clean.name, variants: clean.variants.length });
      return { ok: true as const, id: productId };
    });
  } catch (e) {
    if (pgCode(e) === "23505") return fail("duplicate");
    throw e;
  }
}

export async function deleteProduct(db: Database, ctx: PanelContext, id: string): Promise<Success | CatalogFail> {
  return withTenant(db, scope(ctx), async (tx) => {
    const denied = await gate(tx, ctx, true);
    if (denied) return denied;
    const [row] = await tx.delete(storeProducts).where(eq(storeProducts.id, id)).returning({ name: storeProducts.name });
    if (!row) return fail("not_found" as const);
    await audit(tx, ctx, "product.deleted", id, { name: row.name });
    return { ok: true as const };
  });
}

/** Cambio rapido de existencias desde la lista (sin abrir el producto). null = no llevar inventario. */
export async function setVariantStock(db: Database, ctx: PanelContext, variantId: string, stock: unknown): Promise<Success | CatalogFail> {
  let value: number | null = null;
  if (!empty(stock)) {
    const s = typeof stock === "number" ? stock : Number(text(stock));
    if (!Number.isInteger(s) || s < 0 || s > 1_000_000) return invalid("Las existencias deben ser un número entero de 0 en adelante.");
    value = s;
  }
  return withTenant(db, scope(ctx), async (tx) => {
    const denied = await gate(tx, ctx, true);
    if (denied) return denied;
    const [row] = await tx.update(storeVariants).set({ stock: value, updatedAt: new Date() }).where(eq(storeVariants.id, variantId)).returning({ productId: storeVariants.productId });
    if (!row) return fail("not_found" as const);
    await audit(tx, ctx, "stock.updated", row.productId, { variantId, stock: value });
    return { ok: true as const };
  });
}

export async function setProductActive(db: Database, ctx: PanelContext, id: string, active: boolean): Promise<Success | CatalogFail> {
  return withTenant(db, scope(ctx), async (tx) => {
    const denied = await gate(tx, ctx, true);
    if (denied) return denied;
    const [row] = await tx.update(storeProducts).set({ active, updatedAt: new Date() }).where(eq(storeProducts.id, id)).returning({ id: storeProducts.id });
    if (!row) return fail("not_found" as const);
    await audit(tx, ctx, active ? "product.shown" : "product.hidden", id, {});
    return { ok: true as const };
  });
}

// ----------------------------------------------------------------------------------------- fotos

/** Agrega una foto (data URL JPEG o PNG, ya reducida en el navegador). `variantId` la liga a una variante del mismo producto. */
export async function addProductImage(
  db: Database,
  ctx: PanelContext,
  input: { productId: string; image: unknown; variantId?: string | null },
): Promise<Success<{ id: string }> | CatalogFail> {
  if (typeof input.image !== "string") return fail("invalid_image");
  if (input.image.length > IMAGE_MAX_CHARS + 40) return fail("image_too_large");
  const m = IMAGE_RE.exec(input.image);
  if (!m) return fail("invalid_image");
  const [, mimeType, data] = m;
  const bytes = Math.floor((data!.length * 3) / 4) - (data!.endsWith("==") ? 2 : data!.endsWith("=") ? 1 : 0);

  return withTenant(db, scope(ctx), async (tx) => {
    const denied = await gate(tx, ctx, true);
    if (denied) return denied;
    const [product] = await tx.select({ id: storeProducts.id }).from(storeProducts).where(eq(storeProducts.id, input.productId));
    if (!product) return fail("not_found" as const);
    if (input.variantId) {
      const [v] = await tx.select({ id: storeVariants.id }).from(storeVariants).where(and(eq(storeVariants.id, input.variantId), eq(storeVariants.productId, product.id)));
      if (!v) return fail("not_found" as const);
    }
    const [{ count } = { count: 0 }] = await tx.select({ count: sql<number>`count(*)::int` }).from(storeProductImages).where(eq(storeProductImages.productId, product.id));
    if (Number(count) >= MAX_IMAGES_PER_PRODUCT) return fail("too_many_images" as const);
    const [row] = await tx
      .insert(storeProductImages)
      .values({ tenantId: ctx.tenantId, productId: product.id, variantId: input.variantId ?? null, mimeType: mimeType!, data: data!, bytes, sortOrder: Number(count) })
      .returning({ id: storeProductImages.id });
    await audit(tx, ctx, "image.added", product.id, { imageId: row!.id, bytes });
    return { ok: true as const, id: row!.id };
  });
}

export async function deleteProductImage(db: Database, ctx: PanelContext, imageId: string): Promise<Success | CatalogFail> {
  return withTenant(db, scope(ctx), async (tx) => {
    const denied = await gate(tx, ctx, true);
    if (denied) return denied;
    const [row] = await tx.delete(storeProductImages).where(eq(storeProductImages.id, imageId)).returning({ productId: storeProductImages.productId });
    if (!row) return fail("not_found" as const);
    await audit(tx, ctx, "image.deleted", row.productId, { imageId });
    return { ok: true as const };
  });
}
