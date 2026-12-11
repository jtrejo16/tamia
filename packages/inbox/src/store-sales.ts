import type { PaymentLinkInput, PaymentLinkResult, PaymentLinks } from "@empleado/agent";
import { encodeTemplateMessage, isWithinServiceWindow, STORE_TEMPLATES, storeNoticeParams, type StoreNoticeKind } from "@empleado/channels";
import {
  auditLog,
  channels,
  contacts,
  conversations,
  messages,
  paymentConnectionTenant,
  paymentConnections,
  storeOrderItems,
  storeOrders,
  storeSettings,
  storeVariants,
  templates,
  tenants,
  withTenant,
  type Database,
  type StoreOrderStatus,
  type Tx,
} from "@empleado/db";
import { decryptSecret, encryptSecret, hasModule, modulesFor } from "@empleado/shared";
import { randomUUID } from "node:crypto";
import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { parsePriceToCents } from "./csv";
import { can, fail, type Failure, type PanelContext, type Success } from "./types";

/**
 * Ventas de la tienda con la cuenta de Mercado Pago DEL NEGOCIO (OAuth): el dinero va directo a su cuenta, nunca a Jovia.
 *
 *  - Conectar: el dueño autoriza a la app de Jovia en Mercado Pago; guardamos su token cifrado (ligado al negocio).
 *  - Cobrar: por cada pedido se crea una orden de Checkout Pro (API de Orders) y su checkout_url es la liga de pago, con el token del negocio.
 *  - Aviso de pago: Mercado Pago avisa (tema "order") a /api/webhooks/mercadopago/orders. No se confia en el aviso: se consulta
 *    la orden con el token del negocio, se verifica que sea de SU cuenta y del monto del pedido, y entonces se marca
 *    pagado, se descuentan existencias y se le confirma al cliente.
 */

export interface MercadoPagoAppDeps {
  clientId: string;
  clientSecret: string;
  /** Llave AES-256 (ENCRYPTION_KEY). */
  key: Buffer;
  fetch?: typeof fetch;
  apiBase?: string;
  authBase?: string;
  /** Pruebas: al canjear el codigo se piden credenciales de prueba (test_token). */
  testMode?: boolean;
}

const API = "https://api.mercadopago.com";
const AUTH = "https://auth.mercadopago.com";
/** Se renueva el token si vence en menos de esto. */
const REFRESH_MARGIN_MS = 7 * 24 * 3600_000;

const scope = (ctx: PanelContext) => ({ tenantId: ctx.tenantId, userId: ctx.userId });
const aad = (tenantId: string) => `mp:${tenantId}`;
/** Monto en pesos como texto con dos decimales ("349.90"), como lo pide la API de Orders. */
const money = (cents: number) => (Math.round(cents) / 100).toFixed(2);
/** Monto para mostrarle al cliente ("$799.00 MXN"). */
const moneyLabel = (cents: number) => `$${(cents / 100).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MXN`;

export class MercadoPagoAppError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "MercadoPagoAppError";
  }
}

async function mpCall<T>(deps: Pick<MercadoPagoAppDeps, "fetch" | "apiBase">, method: string, path: string, token: string | null, body?: unknown, extraHeaders?: Record<string, string>): Promise<T> {
  let res: Response;
  try {
    res = await (deps.fetch ?? fetch)(`${(deps.apiBase ?? API).replace(/\/$/, "")}${path}`, {
      method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json", ...extraHeaders },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    throw new MercadoPagoAppError(`Fallo de red con Mercado Pago (${e instanceof Error ? e.name : "error"})`, 0);
  }
  const json = (await res.json().catch(() => ({}))) as T & { message?: string; error?: string };
  if (!res.ok) {
    // Mercado Pago explica el rechazo en el cuerpo (message/error/errors/cause): se deja en el mensaje para el log (no trae secretos).
    const detail = JSON.stringify(json).slice(0, 400);
    throw new MercadoPagoAppError(`Mercado Pago respondio ${res.status}: ${json.message ?? json.error ?? ""} ${detail}`.trim(), res.status);
  }
  return json;
}

// ------------------------------------------------------------------------------------------ conexion (OAuth)

export function buildMercadoPagoAuthUrl(deps: Pick<MercadoPagoAppDeps, "clientId" | "authBase">, input: { redirectUri: string; state: string }): string {
  const q = new URLSearchParams({ client_id: deps.clientId, response_type: "code", platform_id: "mp", state: input.state, redirect_uri: input.redirectUri });
  return `${(deps.authBase ?? AUTH).replace(/\/$/, "")}/authorization?${q.toString()}`;
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  user_id?: number | string;
  live_mode?: boolean;
}

export interface PaymentConnectionView {
  connected: boolean;
  accountLabel: string | null;
  status: "active" | "error" | null;
  lastError: string | null;
  liveMode: boolean | null;
}

export async function connectMercadoPago(
  db: Database,
  deps: MercadoPagoAppDeps,
  ctx: PanelContext,
  input: { code: string; redirectUri: string },
): Promise<Success | Failure<"forbidden" | "mp_rejected" | "mp_down">> {
  if (!can(ctx.role, "configure")) return fail("forbidden");
  let token: TokenResponse;
  try {
    token = await mpCall<TokenResponse>(deps, "POST", "/oauth/token", null, {
      client_id: deps.clientId,
      client_secret: deps.clientSecret,
      grant_type: "authorization_code",
      code: input.code,
      redirect_uri: input.redirectUri,
      ...(deps.testMode ? { test_token: true } : {}),
    });
  } catch (e) {
    const status = e instanceof MercadoPagoAppError ? e.status : 0;
    console.error(`[mercadopago-store] no se pudo canjear el codigo (${status}): ${e instanceof Error ? e.message : e}`);
    return fail(status === 0 || status >= 500 ? "mp_down" : "mp_rejected");
  }
  if (!token.access_token || token.user_id == null) return fail("mp_rejected");

  // Nombre de la cuenta para mostrarlo en Ajustes (mejor esfuerzo).
  let label: string | null = null;
  try {
    const me = await mpCall<{ nickname?: string; email?: string; first_name?: string }>(deps, "GET", "/users/me", token.access_token);
    label = me.email ?? me.nickname ?? me.first_name ?? null;
  } catch {
    /* no pasa nada */
  }

  const values = {
    accountId: String(token.user_id),
    accountLabel: label,
    accessTokenEnc: encryptSecret(token.access_token, deps.key, aad(ctx.tenantId)),
    refreshTokenEnc: token.refresh_token ? encryptSecret(token.refresh_token, deps.key, aad(ctx.tenantId)) : null,
    expiresAt: token.expires_in ? new Date(Date.now() + token.expires_in * 1000) : null,
    liveMode: token.live_mode ?? true,
    status: "active",
    lastError: null,
    updatedAt: new Date(),
  };
  await withTenant(db, scope(ctx), async (tx) => {
    await tx.insert(paymentConnections).values({ tenantId: ctx.tenantId, provider: "mercadopago", ...values }).onConflictDoUpdate({ target: paymentConnections.tenantId, set: values });
    await tx.insert(auditLog).values({ tenantId: ctx.tenantId, userId: ctx.userId, action: "payments.connect", entity: "payment_connections", diff: { provider: "mercadopago", account: label } as never });
  });
  return { ok: true };
}

export async function disconnectMercadoPago(db: Database, ctx: PanelContext): Promise<Success | Failure<"forbidden">> {
  if (!can(ctx.role, "configure")) return fail("forbidden");
  await withTenant(db, scope(ctx), async (tx) => {
    await tx.delete(paymentConnections);
    await tx.insert(auditLog).values({ tenantId: ctx.tenantId, userId: ctx.userId, action: "payments.disconnect", entity: "payment_connections" });
  });
  return { ok: true };
}

/** Token vigente del negocio (lo renueva si esta por vencer). null si no hay conexion o ya no sirve. */
export async function mercadoPagoTokenFor(db: Database, deps: MercadoPagoAppDeps, tenantId: string, now = new Date()): Promise<{ token: string; accountId: string } | null> {
  const [row] = await withTenant(db, { tenantId }, (tx) => tx.select().from(paymentConnections));
  if (!row || row.status !== "active") return null;
  let token: string;
  try {
    token = decryptSecret(row.accessTokenEnc, deps.key, aad(tenantId));
  } catch {
    return null;
  }
  if (row.expiresAt && row.expiresAt.getTime() - now.getTime() < REFRESH_MARGIN_MS && row.refreshTokenEnc) {
    try {
      const refreshed = await mpCall<TokenResponse>(deps, "POST", "/oauth/token", null, {
        client_id: deps.clientId,
        client_secret: deps.clientSecret,
        grant_type: "refresh_token",
        refresh_token: decryptSecret(row.refreshTokenEnc, deps.key, aad(tenantId)),
      });
      if (!refreshed.access_token) throw new MercadoPagoAppError("Sin token en la renovacion", 400);
      token = refreshed.access_token;
      await withTenant(db, { tenantId }, (tx) =>
        tx
          .update(paymentConnections)
          .set({
            accessTokenEnc: encryptSecret(token, deps.key, aad(tenantId)),
            ...(refreshed.refresh_token ? { refreshTokenEnc: encryptSecret(refreshed.refresh_token, deps.key, aad(tenantId)) } : {}),
            expiresAt: refreshed.expires_in ? new Date(now.getTime() + refreshed.expires_in * 1000) : null,
            updatedAt: now,
          })
          .where(eq(paymentConnections.id, row.id)),
      );
    } catch (e) {
      const status = e instanceof MercadoPagoAppError ? e.status : 0;
      if (status >= 400 && status < 500) {
        await withTenant(db, { tenantId }, (tx) =>
          tx.update(paymentConnections).set({ status: "error", lastError: "Mercado Pago ya no acepta el permiso: vuelve a conectar la cuenta.", updatedAt: now }).where(eq(paymentConnections.id, row.id)),
        );
        return null;
      }
      // Falla temporal: el token actual aun sirve unos dias.
      if (row.expiresAt.getTime() <= now.getTime()) return null;
    }
  }
  return { token, accountId: row.accountId };
}

// ------------------------------------------------------------------------------------------ ligas de pago

/** Implementacion de las ligas de pago que usa el asistente (Checkout Pro con la API de Orders, con el token del negocio). */
export function createStorePaymentLinks(db: Database, deps: MercadoPagoAppDeps): PaymentLinks {
  return {
    async create(tenantId: string, input: PaymentLinkInput): Promise<PaymentLinkResult> {
      const auth = await mercadoPagoTokenFor(db, deps, tenantId);
      if (!auth) return { ok: false, error: "not_connected" };
      const items = input.items.map((i) => ({ title: i.title.slice(0, 250), quantity: i.quantity, unit_price: money(i.unitPriceCents) }));
      if (input.shippingCents > 0) items.push({ title: "Envío", quantity: 1, unit_price: money(input.shippingCents) });
      const total = input.items.reduce((n, i) => n + i.unitPriceCents * i.quantity, 0) + Math.max(0, input.shippingCents);
      const hours = Math.max(1, Math.ceil((input.expiresAt.getTime() - Date.now()) / 3600_000));
      const base = {
        type: "online",
        processing_mode: "manual",
        total_amount: money(total),
        external_reference: input.orderId,
        description: `Pedido #${input.number}`.slice(0, 150),
        expiration_time: `PT${hours}H`,
      };
      const attempt = (orderItems: Array<{ title: string; quantity: number; unit_price: string }>) =>
        mpCall<{ id?: string; checkout_url?: string }>(deps, "POST", "/v1/orders", auth.token, { ...base, items: orderItems }, { "X-Idempotency-Key": randomUUID() });
      try {
        let order: { id?: string; checkout_url?: string };
        try {
          order = await attempt(items);
        } catch (e) {
          // Si Mercado Pago no acepta varios articulos en una orden, se manda uno solo con el total del pedido.
          if (!(e instanceof MercadoPagoAppError) || e.status !== 400 || items.length < 2) throw e;
          order = await attempt([{ title: `Pedido #${input.number}`, quantity: 1, unit_price: money(total) }]);
        }
        if (!order.id || !order.checkout_url) return { ok: false, error: "provider_error" };
        return { ok: true, url: order.checkout_url, preferenceId: order.id };
      } catch (e) {
        console.error(`[mercadopago-store] no se pudo crear la liga (${e instanceof MercadoPagoAppError ? e.status : 0}): ${e instanceof Error ? e.message : e}`);
        return { ok: false, error: "provider_error" };
      }
    },
  };
}

/**
 * Marca pagado un pedido (aviso de Mercado Pago o a mano desde el panel): descuenta existencias y deja en cola la
 * confirmacion al cliente. Devuelve el id de ese mensaje para encolarlo. Idempotente: un pedido ya pagado no cambia.
 */
export async function markStoreOrderPaid(
  tx: Tx,
  input: { tenantId: string; orderId: string; provider: "mercadopago" | "manual"; paymentId?: string | null; paymentStatus?: string | null; userId?: string | null; now: Date },
): Promise<{ applied: boolean; messageId: string | null }> {
  const [order] = await tx.select().from(storeOrders).where(eq(storeOrders.id, input.orderId)).for("update");
  if (!order || order.status === "paid" || order.status === "shipped" || order.status === "delivered") return { applied: false, messageId: null };

  // Existencias: se descuentan al pagar. Si ya no alcanzaban, se marca para que el equipo lo revise (el cobro ya ocurrio).
  const items = await tx.select().from(storeOrderItems).where(eq(storeOrderItems.orderId, order.id));
  let shortage = false;
  const variantIds = items.flatMap((i) => (i.variantId ? [i.variantId] : []));
  const stock = variantIds.length ? await tx.select({ id: storeVariants.id, stock: storeVariants.stock }).from(storeVariants).where(inArray(storeVariants.id, variantIds)).for("update") : [];
  for (const item of items) {
    const v = stock.find((s) => s.id === item.variantId);
    if (!v || v.stock === null) continue;
    if (v.stock < item.quantity) shortage = true;
    await tx.update(storeVariants).set({ stock: sql`greatest(${storeVariants.stock} - ${item.quantity}, 0)` }).where(eq(storeVariants.id, v.id));
  }

  await tx
    .update(storeOrders)
    .set({
      status: "paid",
      paidAt: input.now,
      paymentProvider: input.provider === "manual" && order.paymentProvider === "mercadopago" ? "manual" : input.provider,
      paymentId: input.paymentId ?? order.paymentId,
      paymentStatus: input.paymentStatus ?? (input.provider === "manual" ? "manual" : "approved"),
      stockShortage: shortage,
      cancelledAt: null,
      cancelReason: null,
      notifiedAt: null,
      updatedAt: input.now,
    })
    .where(eq(storeOrders.id, order.id));
  await tx.insert(auditLog).values({
    tenantId: input.tenantId,
    userId: input.userId ?? null,
    action: "store_order.paid",
    entity: "store_order",
    entityId: order.id,
    diff: { number: order.number, provider: input.provider, paymentId: input.paymentId ?? null, shortage } as never,
  });

  // Confirmacion al cliente por la misma conversacion.
  const messageId = await queueStoreNotice(tx, input.tenantId, order, "paid", `¡Recibimos tu pago! ✅ Tu pedido #${order.number} por ${moneyLabel(order.totalCents)} quedó pagado. Te avisamos por aquí cuando lo enviemos.`, input.now);
  return { applied: true, messageId };
}

type OrderRow = typeof storeOrders.$inferSelect;

/**
 * Deja en cola un aviso al cliente por la conversacion del pedido (no en el probador ni en llamadas). Devuelve su id, o null si no
 * hay a donde mandarlo. Dentro de la ventana de 24 h de WhatsApp va el texto libre; fuera de ella solo se permiten plantillas: si el
 * negocio ya tiene la plantilla aprobada se usa esa, y si no se deja el texto (el envio lo marcara como fuera de ventana).
 */
async function queueStoreNotice(
  tx: Tx,
  tenantId: string,
  order: OrderRow,
  kind: StoreNoticeKind,
  text: string,
  now: Date,
  extra: { carrier?: string | null; trackingNumber?: string | null; trackingUrl?: string | null } = {},
): Promise<string | null> {
  if (!order.conversationId) return null;
  const [conv] = await tx
    .select({ channelId: conversations.channelId, type: channels.type, lastInboundAt: conversations.lastInboundAt })
    .from(conversations)
    .innerJoin(channels, eq(channels.id, conversations.channelId))
    .where(eq(conversations.id, order.conversationId));
  if (!conv || conv.type === "playground" || conv.type === "voice") return null;

  let type: "text" | "template" = "text";
  let body = text;
  if (conv.type === "whatsapp" && !isWithinServiceWindow(conv.lastInboundAt, now)) {
    const def = STORE_TEMPLATES[kind];
    const [approved] = await tx
      .select({ id: templates.id })
      .from(templates)
      .where(and(eq(templates.channelId, conv.channelId), eq(templates.name, def.name), eq(templates.language, def.language), eq(templates.status, "approved")));
    if (approved) {
      const [tenant] = await tx.select({ name: tenants.name }).from(tenants).where(eq(tenants.id, tenantId));
      type = "template";
      body = encodeTemplateMessage(def, storeNoticeParams(kind, { customer: order.customerName.split(/\s+/)[0] ?? order.customerName, number: order.number, business: tenant?.name ?? "la tienda", paymentUrl: order.paymentUrl, ...extra }), []);
    }
  }
  const [m] = await tx
    .insert(messages)
    .values({ tenantId, conversationId: order.conversationId, channelId: conv.channelId, direction: "out", sender: "bot", type, body, status: "queued" })
    .returning({ id: messages.id });
  // Una plantilla no abre la ventana de 24 h (lastInboundAt no se toca), pero si cuenta como ultimo mensaje.
  if (type === "template") await tx.update(conversations).set({ lastMessageAt: now, updatedAt: now }).where(eq(conversations.id, order.conversationId));
  return m?.id ?? null;
}

/** Lo que se le dice al cliente cuando su pago no se completo. Sin texto = no se avisa (aun esta en proceso). */
function unpaidMessage(status: string, number: number): string | null {
  if (status === "failed" || status === "canceled" || status === "cancelled" || status === "rejected") {
    return `No pudimos procesar el pago de tu pedido #${number}. 😕 Si quieres intentarlo de nuevo con otra tarjeta o medio de pago, escríbenos «liga nueva» y te la mandamos.`;
  }
  if (status === "expired") return `La liga de pago de tu pedido #${number} venció. Si todavía lo quieres, escríbenos «liga nueva» y te mandamos otra.`;
  return null;
}


interface RawOrder {
  id?: string;
  status?: string;
  external_reference?: string;
  total_amount?: string | number;
  total_paid_amount?: string | number;
  currency?: string;
  user_id?: string | number;
  transactions?: { payments?: Array<{ id?: string }> };
}

export type StoreOrderNoticeResult =
  | { status: "paid"; tenantId: string; orderId: string; messageId: string | null }
  | { status: "updated"; tenantId: string; orderId: string; paymentStatus: string; messageId: string | null }
  | { status: "ignored"; reason: "not_connected" | "not_found" | "other_account" | "amount_mismatch" | "already" };

/**
 * Aviso de Mercado Pago (tema "order") de una orden de la tienda. El aviso llega a UNA url de la app de Jovia y trae la cuenta
 * vendedora (user_id): con ella se ubica al negocio. No se confia en el contenido: se consulta la orden con el token del negocio.
 */
export async function handleStoreOrderNotice(db: Database, deps: MercadoPagoAppDeps, input: { accountId: string; mpOrderId: string; now?: Date }): Promise<StoreOrderNoticeResult> {
  const now = input.now ?? new Date();
  const tenantId = await paymentConnectionTenant(db, "mercadopago", input.accountId);
  if (!tenantId) return { status: "ignored", reason: "not_connected" };
  const auth = await mercadoPagoTokenFor(db, deps, tenantId, now);
  if (!auth || auth.accountId !== input.accountId) return { status: "ignored", reason: "not_connected" };
  return syncStoreOrderFromMp(db, deps, tenantId, auth, input.mpOrderId, now);
}

/**
 * Consulta la orden a Mercado Pago con el token del negocio y la refleja en el pedido: pagada → pagado (descuenta piezas y avisa);
 * rechazada, cancelada o vencida → se guarda el estado y se le avisa UNA vez al cliente. Lo usan el aviso (webhook), el boton
 * «Revisar pago» del panel y el revisor del worker.
 */
async function syncStoreOrderFromMp(db: Database, deps: MercadoPagoAppDeps, tenantId: string, auth: { token: string; accountId: string }, mpOrderId: string, now: Date): Promise<StoreOrderNoticeResult> {
  const o = await mpCall<RawOrder>(deps, "GET", `/v1/orders/${encodeURIComponent(mpOrderId)}`, auth.token);
  // La orden debe ser de la cuenta conectada por ESTE negocio.
  if (o.user_id != null && String(o.user_id) !== auth.accountId) return { status: "ignored", reason: "other_account" };
  const orderId = o.external_reference ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(orderId)) return { status: "ignored", reason: "not_found" };
  const paymentId = o.transactions?.payments?.[0]?.id ?? o.id ?? mpOrderId;

  return withTenant(db, { tenantId }, async (tx): Promise<StoreOrderNoticeResult> => {
    const [order] = await tx.select().from(storeOrders).where(eq(storeOrders.id, orderId));
    if (!order) return { status: "ignored", reason: "not_found" };
    const status = o.status ?? "unknown";
    if (status !== "processed") {
      let messageId: string | null = null;
      if (order.status === "awaiting_payment") {
        await tx.update(storeOrders).set({ paymentId: String(paymentId), paymentStatus: status, updatedAt: now }).where(eq(storeOrders.id, order.id));
        const text = unpaidMessage(status, order.number);
        if (text && order.paymentStatus !== status) messageId = await queueStoreNotice(tx, tenantId, order, "payment_failed", text, now);
      }
      return { status: "updated", tenantId, orderId, paymentStatus: status, messageId };
    }
    if (o.currency && o.currency !== "MXN") return { status: "ignored", reason: "amount_mismatch" };
    const paid = Number(o.total_paid_amount ?? o.total_amount);
    if (!Number.isFinite(paid) || Math.round(paid * 100) < order.totalCents) {
      await tx.update(storeOrders).set({ paymentId: String(paymentId), paymentStatus: "amount_mismatch", updatedAt: now }).where(eq(storeOrders.id, order.id));
      return { status: "ignored", reason: "amount_mismatch" };
    }
    const r = await markStoreOrderPaid(tx, { tenantId, orderId, provider: "mercadopago", paymentId: String(paymentId), paymentStatus: status, now });
    return r.applied ? { status: "paid", tenantId, orderId, messageId: r.messageId } : { status: "ignored", reason: "already" };
  });
}

// ------------------------------------------------------------------------------------------ panel

async function storeGate(tx: Tx, ctx: PanelContext, action: "read" | "manage_appointments" | "configure"): Promise<Failure<"forbidden" | "module_off"> | null> {
  if (!can(ctx.role, action)) return fail("forbidden");
  const [t] = await tx.select({ vertical: tenants.vertical, profile: tenants.profile }).from(tenants).where(eq(tenants.id, ctx.tenantId));
  if (!hasModule(modulesFor(t?.vertical, t?.profile?.modules), "tienda")) return fail("module_off");
  return null;
}

export interface StoreSalesSettingsView {
  /** El servidor tiene la app de Mercado Pago configurada (si no, no se ofrece conectar). */
  mercadoPagoAvailable: boolean;
  connection: PaymentConnectionView;
  shippingFeeCents: number;
  freeShippingFromCents: number | null;
  paymentLinkHours: number;
  /** Horas para recordar el pago UNA vez (0 = no recordar). */
  paymentReminderHours: number;
  /** El negocio tiene WhatsApp: los avisos fuera de la ventana de 24 h necesitan plantillas aprobadas. */
  hasWhatsApp: boolean;
  templates: Array<{ name: string; status: string | null }>;
}

export async function getStoreSalesSettings(db: Database, ctx: PanelContext, options: { mercadoPagoAvailable: boolean }): Promise<Success<{ settings: StoreSalesSettingsView }> | Failure<"forbidden" | "module_off">> {
  return withTenant(db, scope(ctx), async (tx) => {
    const denied = await storeGate(tx, ctx, "read");
    if (denied) return denied;
    const [s] = await tx.select().from(storeSettings);
    const [c] = await tx.select().from(paymentConnections);
    const [wa] = await tx.select({ id: channels.id }).from(channels).where(and(eq(channels.type, "whatsapp"), eq(channels.status, "active"))).limit(1);
    const names = Object.values(STORE_TEMPLATES).map((t) => t.name);
    const have = await tx.select({ name: templates.name, status: templates.status }).from(templates).where(inArray(templates.name, names));
    return {
      ok: true as const,
      settings: {
        mercadoPagoAvailable: options.mercadoPagoAvailable,
        connection: { connected: Boolean(c), accountLabel: c?.accountLabel ?? null, status: c ? (c.status === "error" ? "error" : "active") : null, lastError: c?.lastError ?? null, liveMode: c?.liveMode ?? null },
        shippingFeeCents: s?.shippingFeeCents ?? 0,
        freeShippingFromCents: s?.freeShippingFromCents ?? null,
        paymentLinkHours: s?.paymentLinkHours ?? 48,
        paymentReminderHours: s?.paymentReminderHours ?? 3,
        hasWhatsApp: Boolean(wa),
        templates: names.map((name) => ({ name, status: have.find((h) => h.name === name)?.status ?? null })),
      },
    };
  });
}

/** Guarda el envio y la vigencia de la liga. Montos en pesos ("99", "$1,200.50"); vacio en "gratis desde" = nunca. */
export async function saveStoreSalesSettings(db: Database, ctx: PanelContext, raw: unknown): Promise<Success | Failure<"forbidden" | "module_off"> | (Failure<"invalid"> & { details: string[] })> {
  const b = (raw ?? {}) as Record<string, unknown>;
  const details: string[] = [];
  const asText = (v: unknown) => (typeof v === "number" ? String(v) : typeof v === "string" ? v : "");
  const fee = parsePriceToCents(asText(b.shippingFee ?? "0") || "0");
  if (fee === null || fee < 0 || fee > 100_000_00) details.push("El costo de envío no es un monto válido.");
  const freeRaw = typeof b.freeShippingFrom === "string" ? b.freeShippingFrom.trim() : b.freeShippingFrom;
  const free = freeRaw === "" || freeRaw === null || freeRaw === undefined ? null : parsePriceToCents(asText(freeRaw));
  if (free !== null && (free <= 0 || free > 10_000_000_00)) details.push("«Envío gratis desde» no es un monto válido.");
  if (freeRaw !== "" && freeRaw !== null && freeRaw !== undefined && free === null) details.push("«Envío gratis desde» no es un monto válido.");
  const hours = Number(b.paymentLinkHours ?? 48);
  if (!Number.isInteger(hours) || hours < 1 || hours > 720) details.push("La liga debe valer entre 1 y 720 horas.");
  const reminder = Number(b.paymentReminderHours ?? 3);
  if (!Number.isInteger(reminder) || reminder < 0 || reminder > 72) details.push("El recordatorio de pago debe ser de 0 a 72 horas.");
  if (details.length) return { ok: false, error: "invalid", details };

  return withTenant(db, scope(ctx), async (tx) => {
    const denied = await storeGate(tx, ctx, "configure");
    if (denied) return denied;
    const values = { shippingFeeCents: fee!, freeShippingFromCents: free, paymentLinkHours: hours, paymentReminderHours: reminder, updatedAt: new Date() };
    await tx.insert(storeSettings).values({ tenantId: ctx.tenantId, ...values }).onConflictDoUpdate({ target: storeSettings.tenantId, set: values });
    await tx.insert(auditLog).values({ tenantId: ctx.tenantId, userId: ctx.userId, action: "store.settings", entity: "store_settings", diff: values as never });
    return { ok: true as const };
  });
}

export interface StoreOrderView {
  id: string;
  number: number;
  status: StoreOrderStatus;
  /** Esperando pago con la liga ya vencida. */
  linkExpired: boolean;
  createdAt: Date;
  contactId: string;
  customerName: string;
  customerPhone: string | null;
  channel: string;
  shippingAddress: string;
  mapsUrl: string | null;
  notes: string | null;
  items: Array<{ name: string; variantLabel: string; quantity: number; unitPriceCents: number }>;
  subtotalCents: number;
  shippingCents: number;
  totalCents: number;
  paymentProvider: string | null;
  paymentUrl: string | null;
  paymentStatus: string | null;
  paidAt: Date | null;
  shippedAt: Date | null;
  deliveredAt: Date | null;
  carrier: string | null;
  trackingNumber: string | null;
  trackingUrl: string | null;
  stockShortage: boolean;
  cancelledAt: Date | null;
  cancelReason: string | null;
}

export async function listStoreOrders(
  db: Database,
  ctx: PanelContext,
  options: { status?: StoreOrderStatus | "all"; now?: Date } = {},
): Promise<Success<{ orders: StoreOrderView[] }> | Failure<"forbidden" | "module_off">> {
  const now = options.now ?? new Date();
  return withTenant(db, scope(ctx), async (tx) => {
    const denied = await storeGate(tx, ctx, "read");
    if (denied) return denied;
    const where = options.status && options.status !== "all" ? eq(storeOrders.status, options.status) : undefined;
    const rows = await tx.select().from(storeOrders).where(where).orderBy(desc(storeOrders.createdAt)).limit(200);
    const items = rows.length ? await tx.select().from(storeOrderItems).where(inArray(storeOrderItems.orderId, rows.map((r) => r.id))).orderBy(storeOrderItems.sortOrder) : [];
    return {
      ok: true as const,
      orders: rows.map(
        (o): StoreOrderView => ({
          id: o.id,
          number: o.number,
          status: o.status,
          linkExpired: o.status === "awaiting_payment" && Boolean(o.paymentExpiresAt && o.paymentExpiresAt < now),
          createdAt: o.createdAt,
          contactId: o.contactId,
          customerName: o.customerName,
          customerPhone: o.customerPhone,
          channel: o.channel,
          shippingAddress: o.shippingAddress,
          mapsUrl: o.latitude !== null && o.longitude !== null ? `https://www.google.com/maps?q=${o.latitude},${o.longitude}` : null,
          notes: o.notes,
          items: items.filter((i) => i.orderId === o.id).map((i) => ({ name: i.name, variantLabel: i.variantLabel, quantity: i.quantity, unitPriceCents: i.unitPriceCents })),
          subtotalCents: o.subtotalCents,
          shippingCents: o.shippingCents,
          totalCents: o.totalCents,
          paymentProvider: o.paymentProvider,
          paymentUrl: o.paymentUrl,
          paymentStatus: o.paymentStatus,
          paidAt: o.paidAt,
          shippedAt: o.shippedAt,
          deliveredAt: o.deliveredAt,
          carrier: o.carrier,
          trackingNumber: o.trackingNumber,
          trackingUrl: o.trackingUrl,
          stockShortage: o.stockShortage,
          cancelledAt: o.cancelledAt,
          cancelReason: o.cancelReason,
        }),
      ),
    };
  });
}

/** Acciones del equipo sobre un pedido: marcarlo pagado (transferencia, efectivo...) o cancelarlo (solo si no se ha pagado). */
/**
 * Recordatorio de pago (worker): a un pedido con liga sin pagar pasadas las horas del negocio se le recuerda UNA vez, con su liga.
 * Devuelve el mensaje a encolar, o por que no se mando. Respeta a quien pidio no recibir mensajes.
 */
export async function remindStoreOrderPayment(
  db: Database,
  tenantId: string,
  orderId: string,
  now = new Date(),
): Promise<{ status: "sent"; messageId: string | null } | { status: "skipped"; reason: "not_pending" | "opted_out" }> {
  return withTenant(db, { tenantId }, async (tx) => {
    // Reclamo atomico: con mas de un worker no se manda dos veces.
    const [order] = await tx
      .update(storeOrders)
      .set({ paymentRemindedAt: now })
      .where(and(eq(storeOrders.id, orderId), eq(storeOrders.status, "awaiting_payment"), isNull(storeOrders.paymentRemindedAt), isNotNull(storeOrders.paymentUrl)))
      .returning();
    if (!order) return { status: "skipped" as const, reason: "not_pending" as const };
    const [contact] = await tx.select({ optedOutAt: contacts.optedOutAt }).from(contacts).where(eq(contacts.id, order.contactId));
    if (contact?.optedOutAt) return { status: "skipped" as const, reason: "opted_out" as const };
    const text = `Hola 👋 tu pedido #${order.number} por ${moneyLabel(order.totalCents)} sigue esperando tu pago. Aquí está tu liga para terminarlo: ${order.paymentUrl}`;
    const messageId = await queueStoreNotice(tx, tenantId, order, "payment_pending", text, now);
    await tx.insert(auditLog).values({ tenantId, action: "store_order.payment_reminded", entity: "store_order", entityId: order.id, diff: { number: order.number } as never });
    return { status: "sent" as const, messageId };
  });
}

/**
 * Revisor del worker: para un pedido que sigue esperando pago, pregunta a Mercado Pago y lo actualiza (igual que el aviso).
 * Devuelve el mensaje al cliente que hay que encolar (pago aprobado, rechazado o vencido), si lo hubo.
 */
export async function checkStoreOrderPayment(db: Database, deps: MercadoPagoAppDeps, tenantId: string, orderId: string, now = new Date()): Promise<StoreOrderNoticeResult | null> {
  const order = await withTenant(db, { tenantId }, async (tx) => (await tx.select({ status: storeOrders.status, mpOrderId: storeOrders.paymentPreferenceId }).from(storeOrders).where(eq(storeOrders.id, orderId)))[0] ?? null);
  if (!order || order.status !== "awaiting_payment" || !order.mpOrderId) return null;
  const auth = await mercadoPagoTokenFor(db, deps, tenantId, now);
  if (!auth) return null;
  return syncStoreOrderFromMp(db, deps, tenantId, auth, order.mpOrderId, now);
}

/**
 * «Revisar pago» (panel): consulta a Mercado Pago como va el pago de un pedido que sigue esperando y lo actualiza, por si el aviso
 * no llego. Si se acredito pasa a pagado; si lo rechazaron o vencio, se avisa al cliente.
 */
export async function refreshStoreOrderPayment(
  db: Database,
  deps: MercadoPagoAppDeps,
  ctx: PanelContext,
  orderId: string,
  now = new Date(),
): Promise<Success<{ result: StoreOrderNoticeResult }> | Failure<"forbidden" | "module_off" | "not_found" | "not_checkable" | "provider_error">> {
  const order = await withTenant(db, scope(ctx), async (tx) => {
    const denied = await storeGate(tx, ctx, "manage_appointments");
    if (denied) return denied;
    const [row] = await tx.select({ status: storeOrders.status, provider: storeOrders.paymentProvider, mpOrderId: storeOrders.paymentPreferenceId }).from(storeOrders).where(eq(storeOrders.id, orderId));
    return row ?? fail("not_found" as const);
  });
  if ("ok" in order) return order;
  if (order.status !== "awaiting_payment" || order.provider !== "mercadopago" || !order.mpOrderId) return fail("not_checkable");
  const auth = await mercadoPagoTokenFor(db, deps, ctx.tenantId, now);
  if (!auth) return fail("provider_error");
  try {
    return { ok: true, result: await syncStoreOrderFromMp(db, deps, ctx.tenantId, auth, order.mpOrderId, now) };
  } catch {
    return fail("provider_error");
  }
}

export async function updateStoreOrder(
  db: Database,
  ctx: PanelContext,
  orderId: string,
  raw: unknown,
  now = new Date(),
): Promise<Success<{ messageId: string | null }> | Failure<"forbidden" | "module_off" | "not_found" | "invalid" | "already_paid" | "wrong_status">> {
  const b = (raw ?? {}) as Record<string, unknown>;
  const action = b.action;
  if (action !== "mark_paid" && action !== "cancel" && action !== "mark_shipped" && action !== "mark_delivered") return fail("invalid");
  const text = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) || null : null);
  return withTenant(db, scope(ctx), async (tx) => {
    const denied = await storeGate(tx, ctx, "manage_appointments");
    if (denied) return denied;
    const [order] = await tx.select().from(storeOrders).where(eq(storeOrders.id, orderId));
    if (!order) return fail("not_found" as const);
    if (action === "mark_shipped") {
      // Solo un pedido pagado sale a camino. Si ya iba en camino, se pueden corregir la guia y la paqueteria (sin volver a avisar).
      if (order.status !== "paid" && order.status !== "shipped") return fail("wrong_status" as const);
      const carrier = text(b.carrier, 60);
      const trackingNumber = text(b.trackingNumber, 80);
      let trackingUrl = text(b.trackingUrl, 500);
      if (trackingUrl && !/^https?:\/\/\S+$/i.test(trackingUrl)) return fail("invalid" as const);
      if (trackingUrl && !trackingUrl.includes(".")) trackingUrl = null;
      const again = order.status === "shipped";
      await tx.update(storeOrders).set({ status: "shipped", shippedAt: order.shippedAt ?? now, carrier, trackingNumber, trackingUrl, updatedAt: now }).where(eq(storeOrders.id, orderId));
      await tx.insert(auditLog).values({ tenantId: ctx.tenantId, userId: ctx.userId, action: again ? "store_order.tracking_updated" : "store_order.shipped", entity: "store_order", entityId: orderId, diff: { number: order.number, carrier, trackingNumber } as never });
      if (again) return { ok: true as const, messageId: null };
      const lines = [`¡Tu pedido #${order.number} va en camino! 🚚`];
      if (carrier || trackingNumber) lines.push(`${carrier ? `Paquetería: ${carrier}. ` : ""}${trackingNumber ? `Guía: ${trackingNumber}.` : ""}`.trim());
      if (trackingUrl) lines.push(`Puedes rastrearlo aquí: ${trackingUrl}`);
      return { ok: true as const, messageId: await queueStoreNotice(tx, ctx.tenantId, order, "shipped", lines.join("\n"), now, { carrier, trackingNumber, trackingUrl }) };
    }
    if (action === "mark_delivered") {
      if (order.status !== "paid" && order.status !== "shipped") return fail("wrong_status" as const);
      await tx.update(storeOrders).set({ status: "delivered", shippedAt: order.shippedAt ?? now, deliveredAt: now, updatedAt: now }).where(eq(storeOrders.id, orderId));
      await tx.insert(auditLog).values({ tenantId: ctx.tenantId, userId: ctx.userId, action: "store_order.delivered", entity: "store_order", entityId: orderId, diff: { number: order.number } as never });
      return { ok: true as const, messageId: await queueStoreNotice(tx, ctx.tenantId, order, "delivered", `Tu pedido #${order.number} ya fue entregado ✅ ¡Gracias por tu compra! Si algo no quedó bien, escríbenos por aquí.`, now) };
    }
    if (action === "mark_paid") {
      if (order.status !== "awaiting_payment" && order.status !== "cancelled") return fail("already_paid" as const);
      const r = await markStoreOrderPaid(tx, { tenantId: ctx.tenantId, orderId, provider: "manual", userId: ctx.userId, now });
      return { ok: true as const, messageId: r.messageId };
    }
    if (order.status !== "awaiting_payment") return fail("already_paid" as const);
    const reason = typeof b.reason === "string" ? b.reason.trim().slice(0, 200) || null : null;
    await tx.update(storeOrders).set({ status: "cancelled", cancelledAt: now, cancelReason: reason, updatedAt: now }).where(and(eq(storeOrders.id, orderId), eq(storeOrders.status, "awaiting_payment")));
    await tx.insert(auditLog).values({ tenantId: ctx.tenantId, userId: ctx.userId, action: "store_order.cancelled", entity: "store_order", entityId: orderId, diff: { number: order.number, reason } as never });
    return { ok: true as const, messageId: null };
  });
}
