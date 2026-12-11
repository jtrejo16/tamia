import { availableStock, loadCatalog, storeProductImages, withTenant, type CatalogProduct } from "@empleado/db";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { ADDRESS_TOOLS } from "./addresses";
import { STORE_ORDER_TOOLS } from "./store-orders";
import { formatMoney } from "./format";
import { defineModuleTool, registerModulePrompt, registerModuleTools } from "./modules";
import type { ToolResult } from "./types";

/**
 * Modulo "tienda" (ventas en linea): el agente consulta el catalogo REAL (productos, variantes, existencias) y manda
 * las fotos que subio el negocio. Lo que se vende sale solo de aqui: el modelo nunca inventa un producto ni una talla.
 */

/** Con pocas piezas se le dice al cliente cuantas quedan (ayuda a decidir); con muchas, solo "disponible". */
export const LOW_STOCK = 5;
/** Fotos por envio: mas seria saturar el chat. */
export const MAX_PHOTOS_PER_SEND = 3;
/** Productos en una respuesta: con mas se resume por categorias. */
const MAX_RESULTS = 8;

const money = (cents: number) => formatMoney(cents);
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

function describeProduct(p: CatalogProduct) {
  const variants = p.variants.filter((v) => v.active);
  const forSale = variants.map((v) => {
    const left = availableStock(v); // existencias menos lo apartado por pedidos que esperan pago
    const available = left === null || left > 0;
    return {
      variante_id: v.id,
      ...(v.label ? { opciones: v.label } : {}),
      precio: money(v.priceCents ?? p.priceCents),
      disponible: available,
      ...(left !== null && left > 0 && left <= LOW_STOCK ? { quedan: left } : {}),
    };
  });
  const prices = variants.map((v) => v.priceCents ?? p.priceCents);
  const min = prices.length ? Math.min(...prices) : p.priceCents;
  const max = prices.length ? Math.max(...prices) : p.priceCents;
  return {
    producto_id: p.id,
    nombre: p.name,
    ...(p.category ? { categoria: p.category } : {}),
    precio: min === max ? money(min) : `desde ${money(min)} hasta ${money(max)}`,
    ...(p.description ? { descripcion: p.description } : {}),
    ...(p.optionNames.length ? { opciones: p.optionNames.join(", ") } : {}),
    agotado: forSale.every((v) => !v.disponible),
    variantes: forSale,
    fotos: p.images.length,
  };
}

/** Busca en el catalogo. Sin busqueda: resumen por categorias. Exportada para probarla sin base de datos. */
export function consultCatalog(catalog: CatalogProduct[], query?: string): ToolResult {
  const products = catalog.filter((p) => p.active && p.variants.some((v) => v.active));
  if (products.length === 0) {
    return { error: "catalogo_vacio", instruccion: "El negocio todavía no tiene productos en el catálogo: no ofrezcas nada y usa escalar_a_humano si el cliente quiere comprar." };
  }
  const q = norm(query ?? "");
  if (!q) {
    if (products.length <= MAX_RESULTS) return { productos: products.map(describeProduct) };
    const byCategory = new Map<string, CatalogProduct[]>();
    for (const p of products) byCategory.set(p.category ?? "Otros", [...(byCategory.get(p.category ?? "Otros") ?? []), p]);
    return {
      resumen: [...byCategory].map(([categoria, list]) => ({ categoria, productos: list.length, ejemplos: list.slice(0, 4).map((p) => p.name) })),
      instruccion: "Resume las categorías y pregunta qué busca; luego vuelve a llamar buscar_productos con una palabra.",
    };
  }
  const words = q.split(/\s+/).filter((w) => w.length > 1);
  const scored = products
    .map((p) => {
      const hay = norm([p.name, p.category ?? "", p.description ?? "", ...p.variants.map((v) => v.label)].join(" "));
      const name = norm(p.name);
      const score = words.reduce((s, w) => s + (name.includes(w) ? 3 : hay.includes(w) ? 1 : 0), 0);
      return { p, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
  if (scored.length === 0) {
    return {
      encontrado: false,
      categorias: [...new Set(products.map((p) => p.category ?? "Otros"))],
      instruccion: "No hay productos con esa búsqueda: dilo con naturalidad y ofrece las categorías que sí hay. Nunca inventes un producto.",
    };
  }
  return { encontrado: true, productos: scored.slice(0, MAX_RESULTS).map((x) => describeProduct(x.p)) };
}

const buscarProductos = defineModuleTool({
  name: "buscar_productos",
  description:
    "Consulta el catálogo real de la tienda: productos, precios, tallas/colores (variantes) y si hay existencias. Úsala para CUALQUIER pregunta de productos, precios o disponibilidad. Sin 'busqueda' devuelve el catálogo o un resumen por categorías; con una o varias palabras (producto, categoría, color, talla) devuelve el detalle.",
  mutating: false,
  schema: z.object({
    busqueda: z.string().trim().max(120).optional().describe("Lo que busca el cliente, por ejemplo 'playera negra', 'tenis', 'talla M'. Vacío = catálogo completo o resumen."),
  }),
  async execute(args, ctx) {
    const catalog = await withTenant(ctx.db, { tenantId: ctx.tenantId }, (tx) => loadCatalog(tx, ctx.now));
    return consultCatalog(catalog, args.busqueda);
  },
});

const enviarFoto = defineModuleTool({
  name: "enviar_foto_producto",
  description:
    "Envía al cliente las fotos de un producto del catálogo (hasta 3). Si el cliente preguntó por una variante concreta (por ejemplo el color rojo), pasa su variante_id para mandar primero las fotos de esa variante. Úsala cuando pida ver el producto o cuando una foto ayude a decidir.",
  mutating: false,
  schema: z.object({
    producto_id: z.string().uuid().describe("El producto_id que devolvió buscar_productos"),
    variante_id: z.string().uuid().optional().describe("El variante_id, si pidió una talla o color concreto"),
  }),
  async execute(args, ctx) {
    const catalog = await withTenant(ctx.db, { tenantId: ctx.tenantId }, (tx) => loadCatalog(tx));
    const p = catalog.find((x) => x.id === args.producto_id && x.active);
    if (!p) return { error: "producto_no_encontrado", instruccion: "Ese producto no está en el catálogo. Búscalo otra vez con buscar_productos." };
    if (p.images.length === 0) {
      return { error: "sin_foto", instruccion: `«${p.name}» no tiene fotos en el catálogo. Dile que por ahora no tienes foto y, si insiste, usa escalar_a_humano para que el equipo se la mande.` };
    }
    const variant = args.variante_id ? p.variants.find((v) => v.id === args.variante_id) : undefined;
    // Primero las de la variante pedida, luego las generales; nunca las de OTRA variante (otro color confundiria).
    const ofVariant = variant ? p.images.filter((i) => i.variantId === variant.id) : [];
    const general = p.images.filter((i) => i.variantId === null);
    const chosen = [...ofVariant, ...general, ...(variant ? [] : p.images.filter((i) => i.variantId !== null))].slice(0, MAX_PHOTOS_PER_SEND);
    const priceCents = variant?.priceCents ?? p.priceCents;
    const caption = [p.name, variant?.label, money(priceCents)].filter(Boolean).join(" · ");
    for (const img of chosen) ctx.attachments.push({ type: "image", imageId: img.id, caption });
    return { ok: true, fotos_enviadas: chosen.length, ...(variant && ofVariant.length === 0 ? { nota: "No hay foto de esa variante: se mandaron las generales del producto. Díselo." } : {}) };
  },
});

registerModuleTools("tienda", [buscarProductos, enviarFoto, ...ADDRESS_TOOLS, ...STORE_ORDER_TOOLS]);

registerModulePrompt("tienda", {
  tasks: [
    "- Responder dudas de productos, precios, tallas, colores y existencias usando buscar_productos, y mandar fotos con enviar_foto_producto.",
    "- Tomar y guardar la dirección de entrega del cliente (también desde la ubicación que mande por WhatsApp).",
    "- Levantar el pedido y mandar la liga de pago (crear_pedido_tienda, liga_de_pago).",
    "- Decirle al cliente cómo va su pedido: pagado, en camino (con paquetería y guía) o entregado (estado_pedido_tienda).",
  ],
  truthRules: [
    "Productos, precios, variantes (tallas, colores) y existencias salen SOLO de buscar_productos. Si un producto o una variante no aparece, no lo venden: no lo ofrezcas. Si está agotado (disponible: false), dilo y ofrece otra variante o producto que sí haya.",
    "Nunca digas cuántas piezas hay salvo que la herramienta devuelva «quedan»; en ese caso puedes decir que quedan pocas.",
  ],
  flow: `VENDER:
1. Para cualquier producto, precio o talla usa buscar_productos con lo que pide el cliente (una o dos palabras bastan). No respondas de memoria.
2. Si pregunta qué venden, resume las categorías y pregunta qué busca; no pegues listas enormes.
3. Cuando pida ver un producto, o una foto ayude a decidir, usa enviar_foto_producto (con variante_id si pidió un color o talla concretos). No describas una foto que no mandaste.
4. Di los precios en pesos y menciona las opciones que tiene el producto (por ejemplo tallas y colores disponibles).
5. Si quiere comprar, toma nota del producto, la variante y la cantidad, y resuelve la DIRECCIÓN DE ENTREGA (abajo). Con la dirección lista, llama crear_pedido_tienda SIN confirmado, lee el resumen (productos, envío, total y dirección) y, cuando diga que sí, llámala con confirmado=true. Si devuelve liga_de_pago, mándasela completa y tal cual; si no, sigue su instrucción.
6. Si pide otra vez la liga, se le venció o no le abre, usa liga_de_pago. Nunca inventes ni modifiques una liga.
7. Si pregunta por su pedido ("¿ya salió?", "¿dónde va?", "¿cuándo llega?"), usa estado_pedido_tienda y dile lo que devuelva. No prometas fechas de entrega que la herramienta no dé; si no hay guía todavía, dile que el equipo le avisará por aquí en cuanto salga.

DIRECCIÓN DE ENTREGA:
1. Consulta direccion_de_envio. Si tiene una predeterminada, pregúntale si se lo envían ahí (dísela completa); si dice que sí, usa elegir_direccion. Si cambió, pide la nueva.
2. Si no tiene (o cambió), usa pedir_ubicacion: le llega un botón que abre el mapa para marcar su punto. Dile que lo toque o que, si prefiere, escriba la dirección.
3. Si escribe la dirección a mano, toma esos datos y usa pedir_ubicacion para que marque en el mapa el punto exacto (le sirve al repartidor). Si no quiere o no puede, sigue sin la ubicación.
4. Cuando mande su ubicación, consulta direccion_de_envio: trae la dirección sugerida por el mapa. Si el cliente ya escribió calle y número, usa los suyos y toma del mapa solo lo que falte. Si no, confirma siempre el número exterior (el del mapa puede estar mal) y pregunta lo que falte: colonia, código postal. Una o dos preguntas a la vez.
5. Antes de guardar, si no lo dijo, pregunta en UN solo mensaje si tiene número interior y alguna referencia para el repartidor (entre qué calles, color de la casa). Si dice que no, sigue.
6. No le pidas confirmar la dirección con tus propias palabras: llama guardar_direccion SIN confirmado (con usar_ubicacion=true si salió de la ubicación), lee ESE resumen al cliente y pregunta SOLO si es correcta (es la única confirmación de la dirección). En ese mensaje no digas que vas a pasar el pedido a alguien. Cuando diga que sí, llámala con confirmado=true.
7. Nunca inventes una calle, número, colonia o código postal.`,
  escalation: "COMPRAS: el pedido y la liga de pago los genera crear_pedido_tienda. Escala a una persona solo si la herramienta lo indica (el negocio no cobra en línea o falló la liga), si el cliente ya pagó y tiene un problema, o si pide algo fuera del catálogo. No inventes formas de pago, costos de envío ni tiempos de entrega.",
});
