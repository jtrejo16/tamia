import type { PaymentLinkInput, PaymentLinkResult, PaymentLinks } from "@empleado/agent";
import {
  auditLog,
  channels,
  conversations,
  messages,
  paymentConnections,
  storeOrderItems,
  storeOrders,
  storeSettings,
  storeVariants,
  tenants,
  withTenant,
  type Database,
  type StoreOrderStatus,
  type Tx,
} from "@empleado/db";
import { decryptSecret, encryptSecret, hasModule, modulesFor } from "@empleado/shared";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { parsePriceToCents } from "./csv";
import { can, fail, type Failure, type PanelContext, type Success } from "./types";

/**
 * Ventas de la tienda con la cuenta de Mercado Pago DEL NEGOCIO (OAuth): el dinero va directo a su cuenta, nunca a Jovia.
 *
 *  - Conectar: el dueño autoriza a la app de Jovia en Mercado Pago; guardamos su token cifrado (ligado al negocio).
 *  - Cobrar: por cada pedido se crea una "preferencia" de Checkout Pro (liga de pago) con el token del negocio.
 *  - Aviso de pago: Mercado Pago avisa a /api/webhooks/mercadopago/store/<negocio>. No se confia en el aviso: se consulta
 *    el pago con el token del negocio, se verifica que el cobro sea de SU cuenta y del monto del pedido, y entonces se marca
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
}

const API = "https://api.mercadopago.com";
const AUTH = "https://auth.mercadopago.com";
/** Se renueva el token si vence en menos de esto. */
const REFRESH_MARGIN_MS = 7 * 24 * 3600_000;

const scope = (ctx: PanelContext) => ({ tenantId: ctx.tenantId, userId: ctx.userId });
const aad = (tenantId: string) => `mp:${tenantId}`;
const pesos = (cents: number) => Math.round(cents) / 100;

export class MercadoPagoAppError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "MercadoPagoAppError";
  }
}

async function mpCall<T>(deps: Pick<MercadoPagoAppDeps, "fetch" | "apiBase">, method: string, path: string, token: string | null, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await (deps.fetch ?? fetch)(`${(deps.apiBase ?? API).replace(/\/$/, "")}${path}`, {
      method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    throw new MercadoPagoAppError(`Fallo de red con Mercado Pago (${e instanceof Error ? e.name : "error"})`, 0);
  }
  const json = (await res.json().catch(() => ({}))) as T & { message?: string; error?: string };
  if (!res.ok) throw new MercadoPagoAppError(json.message ?? json.error ?? `Mercado Pago respondio ${res.status}`, res.status);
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

/** Implementacion de las ligas de pago que usa el asistente. `baseUrl` = URL publica del panel (para los avisos). */
export function createStorePaymentLinks(db: Database, deps: MercadoPagoAppDeps, baseUrl: string | null): PaymentLinks {
  return {
    async create(tenantId: string, input: PaymentLinkInput): Promise<PaymentLinkResult> {
      const auth = await mercadoPagoTokenFor(db, deps, tenantId);
      if (!auth) return { ok: false, error: "not_connected" };
      const publicBase = baseUrl && /^https:\/\//.test(baseUrl) ? baseUrl.replace(/\/$/, "") : null;
      const items = input.items.map((i) => ({ id: i.id, title: i.title.slice(0, 250), quantity: i.quantity, unit_price: pesos(i.unitPriceCents), currency_id: "MXN" }));
      if (input.shippingCents > 0) items.push({ id: "envio", title: "Envío", quantity: 1, unit_price: pesos(input.shippingCents), currency_id: "MXN" });
      try {
        const pref = await mpCall<{ id?: string; init_point?: string }>(deps, "POST", "/checkout/preferences", auth.token, {
          items,
          external_reference: input.orderId,
          // Sin URL publica (desarrollo local) no hay avisos: el pago se puede marcar a mano en el panel.
          ...(publicBase ? { notification_url: `${publicBase}/api/webhooks/mercadopago/store/${tenantId}` } : {}),
          expires: true,
          expiration_date_to: input.expiresAt.toISOString(),
          statement_descriptor: undefined,
          metadata: { tenant_id: tenantId, order_id: input.orderId, order_number: input.number },
        });
        if (!pref.id || !pref.init_point) return { ok: false, error: "provider_error" };
        return { ok: true, url: pref.init_point, preferenceId: pref.id };
      } catch (e) {
        console.error(`[mercadopago-store] no se pudo crear la liga (${e instanceof MercadoPagoAppError ? e.status : 0}): ${e instanceof Error ? e.message : e}`);
        return { ok: false, error: "provider_error" };
      }
    },
  };
}

// ------------------------------------------------------------------------------------------ pago recibido

const money = (cents: number) => `$${(cents / 100).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MXN`;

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
  let messageId: string | null = null;
  if (order.conversationId) {
    const [conv] = await tx
      .select({ channelId: conversations.channelId, type: channels.type })
      .from(conversations)
      .innerJoin(channels, eq(channels.id, conversations.channelId))
      .where(eq(conversations.id, order.conversationId));
    if (conv && conv.type !== "playground" && conv.type !== "voice") {
      const [m] = await tx
        .insert(messages)
        .values({
          tenantId: input.tenantId,
          conversationId: order.conversationId,
          channelId: conv.channelId,
          direction: "out",
          sender: "bot",
          type: "text",
          body: `¡Recibimos tu pago! ✅ Tu pedido #${order.number} por ${money(order.totalCents)} quedó pagado. Te avisamos por aquí cuando lo enviemos.`,
          status: "queued",
        })
        .returning({ id: messages.id });
      messageId = m?.id ?? null;
    }
  }
  return { applied: true, messageId };
}

interface RawPayment {
  id?: number | string;
  status?: string;
  external_reference?: string;
  collector_id?: number | string;
  transaction_amount?: number;
  currency_id?: string;
}

export type StorePaymentNoticeResult =
  | { status: "paid"; orderId: string; messageId: string | null }
  | { status: "updated"; orderId: string; paymentStatus: string }
  | { status: "ignored"; reason: "not_connected" | "not_found" | "other_account" | "amount_mismatch" | "already" };

/** Aviso de pago de Mercado Pago para un pedido de la tienda. El estado real se consulta con el token del negocio. */
export async function handleStorePaymentNotice(db: Database, deps: MercadoPagoAppDeps, input: { tenantId: string; paymentId: string; now?: Date }): Promise<StorePaymentNoticeResult> {
  const now = input.now ?? new Date();
  const auth = await mercadoPagoTokenFor(db, deps, input.tenantId, now);
  if (!auth) return { status: "ignored", reason: "not_connected" };
  const p = await mpCall<RawPayment>(deps, "GET", `/v1/payments/${encodeURIComponent(input.paymentId)}`, auth.token);
  // El cobro debe ser de la cuenta conectada por ESTE negocio (nadie puede marcar pagado con un pago de otra cuenta).
  if (p.collector_id != null && String(p.collector_id) !== auth.accountId) return { status: "ignored", reason: "other_account" };
  const orderId = p.external_reference ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(orderId)) return { status: "ignored", reason: "not_found" };

  return withTenant(db, { tenantId: input.tenantId }, async (tx): Promise<StorePaymentNoticeResult> => {
    const [order] = await tx.select().from(storeOrders).where(eq(storeOrders.id, orderId));
    if (!order) return { status: "ignored", reason: "not_found" };
    const status = p.status ?? "unknown";
    if (status !== "approved") {
      if (order.status === "awaiting_payment") {
        await tx.update(storeOrders).set({ paymentId: String(p.id ?? input.paymentId), paymentStatus: status, updatedAt: now }).where(eq(storeOrders.id, order.id));
      }
      return { status: "updated", orderId, paymentStatus: status };
    }
    if (p.currency_id && p.currency_id !== "MXN") return { status: "ignored", reason: "amount_mismatch" };
    if (typeof p.transaction_amount === "number" && Math.round(p.transaction_amount * 100) < order.totalCents) {
      await tx.update(storeOrders).set({ paymentId: String(p.id ?? input.paymentId), paymentStatus: "amount_mismatch", updatedAt: now }).where(eq(storeOrders.id, order.id));
      return { status: "ignored", reason: "amount_mismatch" };
    }
    const r = await markStoreOrderPaid(tx, { tenantId: input.tenantId, orderId, provider: "mercadopago", paymentId: String(p.id ?? input.paymentId), paymentStatus: status, now });
    return r.applied ? { status: "paid", orderId, messageId: r.messageId } : { status: "ignored", reason: "already" };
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
}

export async function getStoreSalesSettings(db: Database, ctx: PanelContext, options: { mercadoPagoAvailable: boolean }): Promise<Success<{ settings: StoreSalesSettingsView }> | Failure<"forbidden" | "module_off">> {
  return withTenant(db, scope(ctx), async (tx) => {
    const denied = await storeGate(tx, ctx, "read");
    if (denied) return denied;
    const [s] = await tx.select().from(storeSettings);
    const [c] = await tx.select().from(paymentConnections);
    return {
      ok: true as const,
      settings: {
        mercadoPagoAvailable: options.mercadoPagoAvailable,
        connection: { connected: Boolean(c), accountLabel: c?.accountLabel ?? null, status: c ? (c.status === "error" ? "error" : "active") : null, lastError: c?.lastError ?? null, liveMode: c?.liveMode ?? null },
        shippingFeeCents: s?.shippingFeeCents ?? 0,
        freeShippingFromCents: s?.freeShippingFromCents ?? null,
        paymentLinkHours: s?.paymentLinkHours ?? 48,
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
  if (details.length) return { ok: false, error: "invalid", details };

  return withTenant(db, scope(ctx), async (tx) => {
    const denied = await storeGate(tx, ctx, "configure");
    if (denied) return denied;
    const values = { shippingFeeCents: fee!, freeShippingFromCents: free, paymentLinkHours: hours, updatedAt: new Date() };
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
          stockShortage: o.stockShortage,
          cancelledAt: o.cancelledAt,
          cancelReason: o.cancelReason,
        }),
      ),
    };
  });
}

/** Acciones del equipo sobre un pedido: marcarlo pagado (transferencia, efectivo...) o cancelarlo (solo si no se ha pagado). */
export async function updateStoreOrder(
  db: Database,
  ctx: PanelContext,
  orderId: string,
  raw: unknown,
  now = new Date(),
): Promise<Success<{ messageId: string | null }> | Failure<"forbidden" | "module_off" | "not_found" | "invalid" | "already_paid">> {
  const b = (raw ?? {}) as Record<string, unknown>;
  const action = b.action;
  if (action !== "mark_paid" && action !== "cancel") return fail("invalid");
  return withTenant(db, scope(ctx), async (tx) => {
    const denied = await storeGate(tx, ctx, "manage_appointments");
    if (denied) return denied;
    const [order] = await tx.select().from(storeOrders).where(eq(storeOrders.id, orderId));
    if (!order) return fail("not_found" as const);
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
