import type { CatalogProduct } from "@empleado/db";
import { describe, expect, it } from "vitest";
import { consultCatalog } from "../src/store";

const product = (over: Partial<CatalogProduct> & Pick<CatalogProduct, "name">): CatalogProduct => ({
  id: `p-${over.name}`,
  description: null,
  category: null,
  priceCents: 34990,
  optionNames: [],
  active: true,
  variants: [{ id: `v-${over.name}`, values: [], label: "", sku: null, priceCents: null, stock: null, active: true }],
  images: [],
  ...over,
});

const playera = product({
  name: "Playera básica",
  category: "Playeras",
  optionNames: ["Talla", "Color"],
  variants: [
    { id: "v1", values: ["M", "Negro"], label: "M / Negro", sku: null, priceCents: null, stock: 3, active: true },
    { id: "v2", values: ["L", "Negro"], label: "L / Negro", sku: null, priceCents: null, stock: 0, active: true },
    { id: "v3", values: ["M", "Blanco"], label: "M / Blanco", sku: null, priceCents: 39900, stock: 40, active: true },
    { id: "v4", values: ["S", "Rojo"], label: "S / Rojo", sku: null, priceCents: null, stock: 9, active: false },
  ],
  images: [{ id: "i1", variantId: null, bytes: 10 }],
});

describe("consultar el catálogo", () => {
  it("devuelve precios, existencias sin revelar cuántas hay (salvo pocas) y oculta variantes inactivas", () => {
    const r = consultCatalog([playera], "playera negra") as { productos: Array<Record<string, unknown>> };
    const [p] = r.productos;
    expect(p).toMatchObject({ nombre: "Playera básica", precio: "desde $349.90 MXN hasta $399 MXN", agotado: false, fotos: 1 });
    expect(p!.variantes).toEqual([
      { variante_id: "v1", opciones: "M / Negro", precio: "$349.90 MXN", disponible: true, quedan: 3 },
      { variante_id: "v2", opciones: "L / Negro", precio: "$349.90 MXN", disponible: false },
      { variante_id: "v3", opciones: "M / Blanco", precio: "$399 MXN", disponible: true },
    ]);
  });

  it("busca sin acentos ni mayúsculas, y no inventa lo que no hay", () => {
    expect(consultCatalog([playera], "PLAYERA")).toMatchObject({ encontrado: true });
    expect(consultCatalog([playera], "tenis")).toMatchObject({ encontrado: false, categorias: ["Playeras"] });
    expect(consultCatalog([], "playera")).toMatchObject({ error: "catalogo_vacio" });
    expect(consultCatalog([{ ...playera, active: false }])).toMatchObject({ error: "catalogo_vacio" });
  });

  it("con muchos productos y sin búsqueda resume por categorías", () => {
    const many = Array.from({ length: 12 }, (_, i) => product({ name: `Gorra ${i}`, category: i < 6 ? "Gorras" : "Bolsas" }));
    const r = consultCatalog(many) as { resumen: Array<{ categoria: string; productos: number }> };
    expect(r.resumen.map((c) => [c.categoria, c.productos])).toEqual([["Gorras", 6], ["Bolsas", 6]]);
  });
});
