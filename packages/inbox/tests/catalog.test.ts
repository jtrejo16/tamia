import { tenants } from "@empleado/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addProductImage, deleteProduct, deleteProductImage, getCatalog, getProductImage, saveProduct, setProductActive, setVariantStock } from "../src";
import { dropWorld, makeWorld, openDbs, type Dbs, type World } from "./helpers";

let dbs: Dbs;
const worlds: World[] = [];
beforeAll(() => {
  dbs = openDbs();
});
afterAll(async () => {
  for (const w of worlds) await dropWorld(dbs.owner, w);
  await dbs.app.close();
  await dbs.owner.close();
});

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

/** Un negocio con el giro de tienda en linea. */
async function storeWorld(): Promise<World> {
  const w = await makeWorld(dbs.owner);
  worlds.push(w);
  await dbs.owner.db.update(tenants).set({ vertical: "tienda" }).where(eq(tenants.id, w.tenantId));
  return w;
}

const playera = {
  name: "Playera básica",
  category: "Playeras",
  price: "$349.90",
  optionNames: ["Talla", "Color"],
  variants: [
    { values: ["M", "Negro"], stock: 5 },
    { values: ["L", "Negro"], stock: "0" },
    { values: ["M", "Blanco"], stock: "", price: 399 },
  ],
};

describe("catálogo de la tienda", () => {
  it("crea un producto con variantes, existencias y precio propio", async () => {
    const w = await storeWorld();
    const r = await saveProduct(dbs.app.db, w.owner, playera);
    expect(r.ok).toBe(true);
    const cat = await getCatalog(dbs.app.db, w.viewer);
    if (!cat.ok) throw new Error("sin catálogo");
    const [p] = cat.products;
    expect(p).toMatchObject({ name: "Playera básica", category: "Playeras", priceCents: 34990, optionNames: ["Talla", "Color"], active: true });
    expect(p!.variants.map((v) => [v.label, v.stock, v.priceCents])).toEqual([
      ["M / Negro", 5, null],
      ["L / Negro", 0, null],
      ["M / Blanco", null, 39900],
    ]);
  });

  it("al cambiar el precio del producto, las variantes que tenían el precio anterior copiado siguen al nuevo; las de precio propio no", async () => {
    const w = await storeWorld();
    const r = await saveProduct(dbs.app.db, w.owner, { name: "Camisa", price: "1500", optionNames: ["Talla"], variants: [{ values: ["M"], price: "1500" }, { values: ["L"], price: "1800" }, { values: ["XL"] }] });
    if (!r.ok) throw new Error("no se creó");
    const first = await getCatalog(dbs.app.db, w.owner);
    if (!first.ok) throw new Error("sin catálogo");
    const p = first.products[0]!;
    const again = await saveProduct(dbs.app.db, w.owner, { id: p.id, name: "Camisa", price: "100", optionNames: ["Talla"], variants: p.variants.map((v) => ({ id: v.id, values: v.values, price: v.priceCents === null ? "" : String(v.priceCents / 100) })) });
    expect(again.ok).toBe(true);
    const after = await getCatalog(dbs.app.db, w.owner);
    if (!after.ok) throw new Error("sin catálogo");
    expect(after.products[0]!.priceCents).toBe(10000);
    expect(after.products[0]!.variants.map((v) => [v.label, v.priceCents])).toEqual([["M", null], ["L", 180000], ["XL", null]]);
  });

  it("al editar conserva los ids de las variantes que siguen y borra las que se quitaron", async () => {
    const w = await storeWorld();
    const r = await saveProduct(dbs.app.db, w.owner, playera);
    if (!r.ok) throw new Error("no se creó");
    const before = await getCatalog(dbs.app.db, w.owner);
    if (!before.ok) throw new Error();
    const [m, l] = before.products[0]!.variants;
    // Se intercambian las tallas de dos variantes (choca con el indice unico si no se hace con cuidado) y se quita la tercera.
    const edit = await saveProduct(dbs.app.db, w.owner, {
      ...playera,
      id: r.id,
      variants: [
        { id: m!.id, values: ["L", "Negro"], stock: 2 },
        { id: l!.id, values: ["M", "Negro"], stock: 7 },
      ],
    });
    expect(edit.ok).toBe(true);
    const after = await getCatalog(dbs.app.db, w.owner);
    if (!after.ok) throw new Error();
    expect(after.products[0]!.variants.map((v) => [v.id, v.label, v.stock])).toEqual([
      [m!.id, "L / Negro", 2],
      [l!.id, "M / Negro", 7],
    ]);
  });

  it("un producto sin opciones lleva una sola variante con sus existencias", async () => {
    const w = await storeWorld();
    const r = await saveProduct(dbs.app.db, w.owner, { name: "Gorra", price: 250, variants: [{ values: [], stock: 3 }] });
    expect(r.ok).toBe(true);
    const cat = await getCatalog(dbs.app.db, w.owner);
    if (!cat.ok) throw new Error();
    const v = cat.products[0]!.variants;
    expect(v).toHaveLength(1);
    expect(v[0]).toMatchObject({ label: "", stock: 3 });
    expect(await setVariantStock(dbs.app.db, w.agent, v[0]!.id, 10)).toEqual({ ok: true });
    expect(await setVariantStock(dbs.app.db, w.agent, v[0]!.id, -1)).toMatchObject({ ok: false, error: "invalid" });
  });

  it("valida precio, variantes incompletas y repetidas, y nombres duplicados", async () => {
    const w = await storeWorld();
    const bad = await saveProduct(dbs.app.db, w.owner, {
      name: "Sudadera",
      price: "gratis",
      optionNames: ["Talla"],
      variants: [{ values: ["M"] }, { values: ["m"] }, { values: [""] }],
    });
    expect(bad.ok).toBe(false);
    if (bad.ok || bad.error !== "invalid") throw new Error("debía ser invalid");
    expect(bad.details.join(" ")).toMatch(/precio/);
    expect(bad.details.join(" ")).toMatch(/repetida/);
    expect(bad.details.join(" ")).toMatch(/le falta Talla/);
    expect((await saveProduct(dbs.app.db, w.owner, { name: "Gorra", price: 1 })).ok).toBe(true);
    expect(await saveProduct(dbs.app.db, w.owner, { name: "gorra", price: 2 })).toEqual({ ok: false, error: "duplicate" });
  });

  it("fotos: se suben, se leen, tienen tope y se borran", async () => {
    const w = await storeWorld();
    const r = await saveProduct(dbs.app.db, w.owner, { name: "Gorra", price: 250 });
    if (!r.ok) throw new Error();
    const img = await addProductImage(dbs.app.db, w.agent, { productId: r.id, image: PNG });
    if (!img.ok) throw new Error("no subió la foto");
    const read = await getProductImage(dbs.app.db, w.viewer, img.id);
    expect(read.ok && read.mimeType).toBe("image/png");
    expect(await addProductImage(dbs.app.db, w.owner, { productId: r.id, image: "data:image/webp;base64,AAAA" })).toEqual({ ok: false, error: "invalid_image" });
    for (let i = 0; i < 5; i++) await addProductImage(dbs.app.db, w.owner, { productId: r.id, image: PNG });
    expect(await addProductImage(dbs.app.db, w.owner, { productId: r.id, image: PNG })).toEqual({ ok: false, error: "too_many_images" });
    expect(await deleteProductImage(dbs.app.db, w.owner, img.id)).toEqual({ ok: true });
    expect(await getProductImage(dbs.app.db, w.owner, img.id)).toEqual({ ok: false, error: "not_found" });
  });

  it("permisos, módulo y aislamiento entre negocios", async () => {
    const w = await storeWorld();
    const other = await storeWorld();
    const r = await saveProduct(dbs.app.db, w.owner, { name: "Gorra", price: 250 });
    if (!r.ok) throw new Error();
    expect(await saveProduct(dbs.app.db, w.viewer, { name: "Otra", price: 1 })).toEqual({ ok: false, error: "forbidden" });
    expect(await setProductActive(dbs.app.db, other.owner, r.id, false)).toEqual({ ok: false, error: "not_found" });
    expect(await deleteProduct(dbs.app.db, other.owner, r.id)).toEqual({ ok: false, error: "not_found" });
    const otherCat = await getCatalog(dbs.app.db, other.owner);
    expect(otherCat.ok && otherCat.products).toEqual([]);
    // Un negocio de citas no tiene catálogo.
    const dental = await makeWorld(dbs.owner);
    worlds.push(dental);
    expect(await getCatalog(dbs.app.db, dental.owner)).toEqual({ ok: false, error: "module_off" });
    expect(await deleteProduct(dbs.app.db, w.owner, r.id)).toEqual({ ok: true });
  });
});
