import { availableStock, channels, contactAddresses, conversations, heldStock, loadCatalog, paymentConnections, storeOrderItems, storeOrders, storeSettings, storeVariants, withTenant, type Tx } from "@empleado/db";
import { createHash } from "node:crypto";
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { formatAddress } from "./addresses";
import { formatLocal, formatMoney } from "./format";
import { defineModuleTool } from "./modules";
import { confirmationGate, finishMutation, proposeAction } from "./tools";
import type { ToolResult, TurnContext } from "./types";

/**
 * Pedidos de la tienda en linea: el asistente arma el pedido con el catalogo REAL (precio y existencias del sistema),
 * la direccion predeterminada del cliente y el envio del negocio; al confirmarlo crea el pedido y, si el negocio conecto
 * su Mercado Pago, la liga de pago. Las existencias se descuentan cuando se paga, no antes.
 */

export const MAX_ITEMS = 20;
export const DEFAULT_LINK_HOURS = 48;

const money = (cents: number) => formatMoney(cents);

export interface StoreShipping {
  shippingFeeCents: number;
  freeShippingFromCents: number | null;
  paymentLinkHours: number;
}

/** Envio segun las reglas del negocio. Exportada para probarla. */
export function shippingFor(settings: StoreShipping, subtotalCents: number): number {
  if (settings.freeShippingFromCents !== null && subtotalCents >= settings.freeShippingFromCents) return 0;
  return Math.max(0, settings.shippingFeeCents);
}

async function loadSettings(tx: Tx): Promise<StoreShipping> {
  const [s] = await tx.select().from(storeSettings);
  return {
    shippingFeeCents: s?.shippingFeeCents ?? 0,
    freeShippingFromCents: s?.freeShippingFromCents ?? null,
    paymentLinkHours: s?.paymentLinkHours ?? DEFAULT_LINK_HOURS,
  };
}

async function channelOf(tx: Tx, conversationId: string): Promise<string> {
  const [row] = await tx.select({ type: channels.type }).from(conversations).innerJoin(channels, eq(channels.id, conversations.channelId)).where(eq(conversations.id, conversationId));
  return row?.type ?? "whatsapp";
}

const articulo = z.object({
  variante_id: z.string().uuid().describe("El variante_id que devolvió buscar_productos"),
  cantidad: z.number().int().min(1).max(50),
});

/** Pide (o vuelve a pedir) la liga de pago y la guarda en el pedido. */
async function attachPaymentLink(ctx: TurnContext, order: typeof storeOrders.$inferSelect, items: Array<typeof storeOrderItems.$inferSelect>, hours: number) {
  if (!ctx.payments) return null;
  const expiresAt = new Date(ctx.now.getTime() + hours * 3600_000);
  const link = await ctx.payments.create(ctx.tenantId, {
    orderId: order.id,
    number: order.number,
    items: items.map((i) => ({ id: i.variantId ?? i.id, title: [i.name, i.variantLabel].filter(Boolean).join(" · "), quantity: i.quantity, unitPriceCents: i.unitPriceCents })),
    shippingCents: order.shippingCents,
    expiresAt,
  });
  if (!link.ok) return link;
  await withTenant(ctx.db, { tenantId: ctx.tenantId }, (tx) =>
    tx
      .update(storeOrders)
      .set({ paymentProvider: "mercadopago", paymentPreferenceId: link.preferenceId, paymentUrl: link.url, paymentExpiresAt: expiresAt, updatedAt: ctx.now })
      .where(eq(storeOrders.id, order.id)),
  );
  return { ...link, expiresAt };
}

async function onlinePayments(tx: Tx, ctx: TurnContext): Promise<boolean> {
  if (!ctx.payments) return false;
  const [c] = await tx.select({ status: paymentConnections.status }).from(paymentConnections);
  return c?.status === "active";
}

/** Respuesta cuando ya no alcanzan las piezas (agotado, o quedan menos de las que pide). */
function stockShortage(label: string, left: number): ToolResult {
  return left <= 0
    ? { error: "agotado", producto: label, instruccion: `«${label}» está agotado (o ya lo apartó otro cliente que está por pagar). Díselo y ofrece otra variante o producto que sí haya.` }
    : { error: "sin_existencias_suficientes", producto: label, disponibles: left, instruccion: `Solo quedan ${left} de «${label}». Pregúntale si quiere esa cantidad.` };
}

const crearPedidoTienda = defineModuleTool({
  name: "crear_pedido_tienda",
  description:
    "Crea el pedido de la tienda con los productos (variante_id de buscar_productos y cantidad) y lo envía a la dirección predeterminada del cliente (resuélvela antes con direccion_de_envio). El sistema calcula precios, envío y total. Primero llámala SIN confirmado para obtener el resumen que repites al cliente; cuando diga que sí, llámala otra vez con los mismos datos y confirmado=true: devuelve la liga de pago si el negocio cobra en línea.",
  mutating: true,
  schema: z.object({
    articulos: z.array(articulo).min(1).max(MAX_ITEMS),
    notas: z.string().trim().max(300).optional().describe("Algo para el pedido, por ejemplo 'es regalo'"),
    confirmado: z.boolean().default(false),
  }),
  async execute(args, ctx): Promise<ToolResult> {
    const loaded = await withTenant(ctx.db, { tenantId: ctx.tenantId }, async (tx) => ({
      catalog: await loadCatalog(tx, ctx.now),
      settings: await loadSettings(tx),
      online: await onlinePayments(tx, ctx),
      address: (
        await tx
          .select()
          .from(contactAddresses)
          .where(and(eq(contactAddresses.contactId, ctx.contactId), eq(contactAddresses.isDefault, true)))
          .limit(1)
      )[0],
    }));

    const name = ctx.contact.displayName?.trim();
    if (!name) return { error: "faltan_datos", faltan: ["nombre"], instruccion: "Pide el nombre de quien recibe y guárdalo con guardar_datos_contacto antes de crear el pedido." };
    if (!loaded.address) {
      return { error: "sin_direccion", instruccion: "Primero resuelve la dirección de entrega (direccion_de_envio, guardar_direccion o elegir_direccion) y luego crea el pedido." };
    }

    // Juntar cantidades de la misma variante y validar contra el catalogo real.
    const qty = new Map<string, number>();
    for (const a of args.articulos) qty.set(a.variante_id, (qty.get(a.variante_id) ?? 0) + a.cantidad);
    const notes = args.notas?.trim() || null;
    const stable = {
      articulos: [...qty].map(([variante_id, cantidad]) => ({ variante_id, cantidad })).sort((a, b) => a.variante_id.localeCompare(b.variante_id)),
      notas: notes ?? "",
    };
    const key = createHash("sha256").update(JSON.stringify([stable, loaded.address.id])).digest("hex").slice(0, 32);
    // Si este mismo pedido ya existe (confirmacion repetida), sus piezas ya estan apartadas: no se vuelven a contar contra el cliente.
    const already = await withTenant(ctx.db, { tenantId: ctx.tenantId }, async (tx) =>
      (await tx.select({ id: storeOrders.id }).from(storeOrders).where(and(eq(storeOrders.contactId, ctx.contactId), eq(storeOrders.idempotencyKey, key), eq(storeOrders.status, "awaiting_payment"), gte(storeOrders.createdAt, new Date(ctx.now.getTime() - 30 * 60_000)))).limit(1))[0] ?? null,
    );
    const lines: Array<{ productId: string; variantId: string; name: string; label: string; sku: string | null; unitPriceCents: number; quantity: number }> = [];
    for (const [variantId, quantity] of qty) {
      const product = loaded.catalog.find((p) => p.active && p.variants.some((v) => v.id === variantId));
      const variant = product?.variants.find((v) => v.id === variantId && v.active);
      if (!product || !variant) return { error: "producto_no_encontrado", variante_id: variantId, instruccion: "Esa variante no está en el catálogo. Búscala otra vez con buscar_productos." };
      const label = [product.name, variant.label].filter(Boolean).join(" · ");
      const left = availableStock(variant); // existencias menos lo apartado por pedidos que esperan pago
      if (!already && left !== null && left < quantity) return stockShortage(label, left);
      lines.push({ productId: product.id, variantId, name: product.name, label: variant.label, sku: variant.sku, unitPriceCents: variant.priceCents ?? product.priceCents, quantity });
    }

    const subtotalCents = lines.reduce((s, l) => s + l.unitPriceCents * l.quantity, 0);
    const shippingCents = shippingFor(loaded.settings, subtotalCents);
    const totalCents = subtotalCents + shippingCents;
    const address = formatAddress(loaded.address);
    const detail = lines.map((l) => `${l.quantity} × ${[l.name, l.label].filter(Boolean).join(" (")}${l.label ? ")" : ""} ${money(l.unitPriceCents * l.quantity)}`).join("; ");
    const summary =
      `Pedido: ${detail}. Subtotal ${money(subtotalCents)}, envío ${shippingCents > 0 ? money(shippingCents) : "gratis"}. Total ${money(totalCents)}. ` +
      `Se envía a ${name}: ${address}.` +
      (notes ? ` Nota: ${notes}.` : "") +
      (loaded.online ? " Te mando la liga de pago de Mercado Pago al confirmar." : " El equipo te confirma cómo pagar.");

    const gate = confirmationGate(ctx, "crear_pedido_tienda", stable, args.confirmado, summary);
    if (gate) return gate;
    if (ctx.mode === "dry") return proposeAction(ctx, { tool: "crear_pedido_tienda", args: stable, summary });

    const created = await withTenant(ctx.db, { tenantId: ctx.tenantId }, async (tx) => {
      // Confirmacion repetida: se devuelve el mismo pedido en vez de duplicarlo.
      const [dup] = await tx
        .select()
        .from(storeOrders)
        .where(and(eq(storeOrders.contactId, ctx.contactId), eq(storeOrders.idempotencyKey, key), gte(storeOrders.createdAt, new Date(ctx.now.getTime() - 30 * 60_000))));
      if (dup) return { order: dup, items: await tx.select().from(storeOrderItems).where(eq(storeOrderItems.orderId, dup.id)), duplicate: true };

      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`store:${ctx.tenantId}`}, 0))`); // un numero a la vez
      // Con el candado tomado se vuelve a revisar lo disponible: otro cliente pudo apartar la pieza mientras este confirmaba.
      const held = await heldStock(tx, ctx.now);
      const stocks = await tx.select({ id: storeVariants.id, stock: storeVariants.stock }).from(storeVariants).where(inArray(storeVariants.id, lines.map((l) => l.variantId)));
      for (const l of lines) {
        const left = availableStock({ stock: stocks.find((s) => s.id === l.variantId)?.stock ?? null, reserved: held.get(l.variantId) ?? 0 });
        if (left !== null && left < l.quantity) return { shortage: stockShortage([l.name, l.label].filter(Boolean).join(" · "), left) };
      }
      const [last] = await tx.select({ n: sql<number>`coalesce(max(${storeOrders.number}), 0)` }).from(storeOrders);
      const [order] = await tx
        .insert(storeOrders)
        .values({
          tenantId: ctx.tenantId,
          number: Number(last?.n ?? 0) + 1,
          contactId: ctx.contactId,
          conversationId: ctx.conversationId,
          channel: await channelOf(tx, ctx.conversationId),
          status: "awaiting_payment",
          customerName: name,
          customerPhone: ctx.contact.phoneE164,
          addressId: loaded.address!.id,
          shippingAddress: address,
          latitude: loaded.address!.latitude,
          longitude: loaded.address!.longitude,
          notes,
          subtotalCents,
          shippingCents,
          totalCents,
          idempotencyKey: key,
          createdAt: ctx.now,
          updatedAt: ctx.now,
        })
        .returning();
      const items = await tx
        .insert(storeOrderItems)
        .values(lines.map((l, i) => ({ tenantId: ctx.tenantId, orderId: order!.id, productId: l.productId, variantId: l.variantId, name: l.name, variantLabel: l.label, sku: l.sku, unitPriceCents: l.unitPriceCents, quantity: l.quantity, sortOrder: i })))
        .returning();
      await tx.update(contactAddresses).set({ lastUsedAt: ctx.now }).where(eq(contactAddresses.id, loaded.address!.id));
      return { order: order!, items, duplicate: false };
    });
    if ("shortage" in created) return created.shortage as ToolResult;
    finishMutation(ctx);

    const { order } = created;
    const base = { ok: true, pedido: `#${order.number}`, total: money(order.totalCents) };
    if (created.duplicate && order.paymentUrl && order.paymentExpiresAt && order.paymentExpiresAt > ctx.now) {
      return { ...base, liga_de_pago: order.paymentUrl, instruccion: "Este pedido ya existía: mándale de nuevo la liga de pago tal cual." };
    }
    if (!loaded.online) {
      return { ...base, instruccion: "El negocio no cobra en línea: confirma el pedido y usa escalar_a_humano (tipo otro) con el número de pedido para que el equipo le diga cómo pagar." };
    }
    const link = await attachPaymentLink(ctx, order, created.items, loaded.settings.paymentLinkHours);
    if (!link || !link.ok) {
      return { ...base, error_liga: true, instruccion: "El pedido quedó registrado pero no se pudo generar la liga de pago. Dile que el equipo le manda la forma de pago y usa escalar_a_humano con el número de pedido." };
    }
    return {
      ...base,
      liga_de_pago: link.url,
      vence: formatLocal(link.expiresAt, ctx.tenant.timezone),
      instruccion: "Mándale la liga de pago TAL CUAL (completa, sin cambiarla) y dile que en cuanto se acredite el pago le confirmas por aquí. Puede pagar con tarjeta, OXXO o saldo de Mercado Pago.",
    };
  },
});

const ligaDePago = defineModuleTool({
  name: "liga_de_pago",
  description: "Vuelve a mandar la liga de pago del pedido pendiente más reciente del cliente (genera una nueva si ya venció). Úsala si el cliente la perdió, no le abre o se le venció.",
  mutating: false,
  schema: z.object({}),
  async execute(_args, ctx): Promise<ToolResult> {
    const found = await withTenant(ctx.db, { tenantId: ctx.tenantId }, async (tx) => {
      const [order] = await tx
        .select()
        .from(storeOrders)
        .where(and(eq(storeOrders.contactId, ctx.contactId), eq(storeOrders.status, "awaiting_payment")))
        .orderBy(desc(storeOrders.createdAt))
        .limit(1);
      if (!order) return null;
      return { order, items: await tx.select().from(storeOrderItems).where(eq(storeOrderItems.orderId, order.id)), settings: await loadSettings(tx), online: await onlinePayments(tx, ctx) };
    });
    if (!found) return { error: "sin_pedido_pendiente", instruccion: "El cliente no tiene pedidos pendientes de pago." };
    const { order } = found;
    const base = { pedido: `#${order.number}`, total: money(order.totalCents) };
    if (order.paymentUrl && order.paymentExpiresAt && order.paymentExpiresAt > ctx.now) {
      return { ...base, liga_de_pago: order.paymentUrl, vence: formatLocal(order.paymentExpiresAt, ctx.tenant.timezone), instruccion: "Mándale la liga tal cual." };
    }
    if (!found.online) return { ...base, instruccion: "El negocio no cobra en línea: usa escalar_a_humano para que el equipo le diga cómo pagar." };
    const link = await attachPaymentLink(ctx, order, found.items, found.settings.paymentLinkHours);
    if (!link || !link.ok) return { ...base, error: "liga_no_disponible", instruccion: "No se pudo generar la liga. Usa escalar_a_humano con el número de pedido." };
    return { ...base, liga_de_pago: link.url, vence: formatLocal(link.expiresAt, ctx.tenant.timezone), instruccion: "Mándale la liga nueva tal cual." };
  },
});

const ESTADOS: Record<string, string> = {
  awaiting_payment: "esperando pago",
  paid: "pagado, el equipo lo está preparando",
  shipped: "enviado, va en camino",
  delivered: "entregado",
  cancelled: "cancelado",
};

const estadoPedido = defineModuleTool({
  name: "estado_pedido_tienda",
  description: "Consulta cómo van los pedidos recientes del cliente: si están pagados, enviados (con paquetería, guía y liga de rastreo) o entregados. Úsala cuando pregunte por su pedido.",
  mutating: false,
  schema: z.object({}),
  async execute(_args, ctx): Promise<ToolResult> {
    const rows = await withTenant(ctx.db, { tenantId: ctx.tenantId }, (tx) =>
      tx.select().from(storeOrders).where(eq(storeOrders.contactId, ctx.contactId)).orderBy(desc(storeOrders.createdAt)).limit(3),
    );
    if (rows.length === 0) return { error: "sin_pedidos", instruccion: "El cliente no tiene pedidos. Si quiere comprar, ayúdalo a armar uno." };
    const tz = ctx.tenant.timezone;
    return {
      pedidos: rows.map((o) => ({
        pedido: `#${o.number}`,
        total: money(o.totalCents),
        estado: ESTADOS[o.status] ?? o.status,
        ...(o.status === "awaiting_payment" ? { instruccion: "Aún no paga: si quiere, usa liga_de_pago para mandarle la liga." } : {}),
        ...(o.paidAt ? { pagado: formatLocal(o.paidAt, tz) } : {}),
        ...(o.shippedAt ? { enviado: formatLocal(o.shippedAt, tz) } : {}),
        ...(o.deliveredAt ? { entregado: formatLocal(o.deliveredAt, tz) } : {}),
        ...(o.carrier ? { paqueteria: o.carrier } : {}),
        ...(o.trackingNumber ? { guia: o.trackingNumber } : {}),
        ...(o.trackingUrl ? { rastreo: o.trackingUrl } : {}),
        ...(o.status === "paid" ? { instruccion: "Todavía no sale: dile que el equipo le avisará por aquí en cuanto lo envíen." } : {}),
      })),
    };
  },
});

export const STORE_ORDER_TOOLS = [crearPedidoTienda, ligaDePago, estadoPedido];
