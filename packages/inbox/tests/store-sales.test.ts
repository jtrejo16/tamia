import { decodeTemplateMessage, STORE_TEMPLATES } from "@empleado/channels";
import { contacts, conversations, messages, paymentConnections, storeSettings, templates, storeOrderItems, storeOrders, storeProducts, storeOrdersToCheck, storeOrdersToRemind, storeVariants, tenants, withTenant } from "@empleado/db";
import { encryptSecret } from "@empleado/shared";
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildMercadoPagoAuthUrl, checkStoreOrderPayment, createStorePaymentLinks, getStoreSalesSettings, handleStoreOrderNotice, listStoreOrders, refreshStoreOrderPayment, remindStoreOrderPayment, saveStoreSalesSettings, updateStoreOrder, type MercadoPagoAppDeps } from "../src";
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

const key = randomBytes(32);

/** Fetch falso de Mercado Pago: responde la orden que se le diga (y guarda lo que se le manda). */
function mpWith(order: Record<string, unknown>) {
  const fetchMock = vi.fn(async (url: string) => {
    if (url.includes('/v1/orders/')) return new Response(JSON.stringify(order), { status: 200 });
    return new Response('{}', { status: 404 });
  });
  const deps: MercadoPagoAppDeps = { clientId: 'app', clientSecret: 'secret', key, fetch: fetchMock as unknown as typeof fetch };
  return { deps, fetchMock };
}

const paidOrder = (orderId: string, extra: Record<string, unknown> = {}) => ({ id: 'ORD01TEST', status: 'processed', external_reference: orderId, user_id: 777, currency: 'MXN', total_amount: '799.00', total_paid_amount: '799.00', transactions: { payments: [{ id: 'PAY01TEST' }] }, ...extra });

async function seed(): Promise<{ w: World; orderId: string; variantId: string; accountId: string }> {
  const w = await makeWorld(dbs.owner);
  worlds.push(w);
  const accountId = String(Math.floor(Math.random() * 9e12) + 1e12); // unico por negocio: asi se ubica al negocio por su cuenta
  const db = dbs.owner.db;
  await db.update(tenants).set({ vertical: "tienda" }).where(eq(tenants.id, w.tenantId));
  await db.insert(paymentConnections).values({ tenantId: w.tenantId, accountId, accessTokenEnc: encryptSecret("APP_USR-token", key, `mp:${w.tenantId}`) });
  const [p] = await db.insert(storeProducts).values({ tenantId: w.tenantId, name: "Playera", priceCents: 35000 }).returning();
  const [v] = await db.insert(storeVariants).values({ tenantId: w.tenantId, productId: p!.id, optionValues: [], stock: 2 }).returning();
  const [o] = await db
    .insert(storeOrders)
    .values({
      tenantId: w.tenantId,
      number: 1,
      contactId: w.contactId,
      conversationId: w.conversationId,
      channel: "whatsapp",
      customerName: "Laura",
      shippingAddress: "Calle 60 491, Centro",
      subtotalCents: 70000,
      shippingCents: 9900,
      totalCents: 79900,
      paymentProvider: "mercadopago",
      paymentPreferenceId: "ORD01TEST",
      paymentUrl: "https://mp.example/pay",
    })
    .returning();
  await db.insert(storeOrderItems).values({ tenantId: w.tenantId, orderId: o!.id, productId: p!.id, variantId: v!.id, name: "Playera", unitPriceCents: 35000, quantity: 3 });
  return { w, orderId: o!.id, variantId: v!.id, accountId };
}

const orderOf = (w: World, id: string) => withTenant(dbs.app.db, { tenantId: w.tenantId }, async (tx) => (await tx.select().from(storeOrders).where(eq(storeOrders.id, id)))[0]!);
const stockOf = async (id: string) => (await dbs.owner.db.select().from(storeVariants).where(eq(storeVariants.id, id)))[0]!.stock;

describe("Mercado Pago del negocio", () => {
  it("arma la liga de autorización con el state y la URL de regreso", () => {
    const url = new URL(buildMercadoPagoAuthUrl({ clientId: "app" }, { redirectUri: "https://x.test/cb", state: "abc" }));
    expect(url.origin).toBe("https://auth.mercadopago.com");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ client_id: "app", response_type: "code", platform_id: "mp", state: "abc", redirect_uri: "https://x.test/cb" });
  });
});

describe("liga de pago (Orders)", () => {
  it("crea la orden con el token del negocio y regresa su checkout_url", async () => {
    const { w, orderId, accountId } = await seed();
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ id: "ORD01NEW", checkout_url: "https://www.mercadopago.com.mx/checkout/v1/redirect?order_id=ORD01NEW" }), { status: 201 });
    });
    const links = createStorePaymentLinks(dbs.app.db, { clientId: "app", clientSecret: "s", key, fetch: fetchMock as unknown as typeof fetch });
    const r = await links.create(w.tenantId, { orderId, number: 1, items: [{ id: "v1", title: "Playera", quantity: 2, unitPriceCents: 34990 }], shippingCents: 9900, expiresAt: new Date(Date.now() + 48 * 3600_000) });
    expect(r).toMatchObject({ ok: true, url: expect.stringContaining("checkout/v1/redirect"), preferenceId: "ORD01NEW" });
    expect(calls[0]!.url).toBe("https://api.mercadopago.com/v1/orders");
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer APP_USR-token");
    expect(headers["X-Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.parse(String(calls[0]!.init.body))).toMatchObject({
      type: "online",
      processing_mode: "manual",
      total_amount: "798.80",
      external_reference: orderId,
      expiration_time: expect.stringMatching(/^PT(47|48)H$/),
      items: [{ title: "Playera", quantity: 2, unit_price: "349.90" }, { title: "Envío", quantity: 1, unit_price: "99.00" }],
    });
    expect(accountId).toBeTruthy();
  });

  it("si Mercado Pago no acepta varios artículos, reintenta con uno solo por el total", async () => {
    const { w, orderId } = await seed();
    const bodies: Array<{ items: unknown[]; total_amount: string }> = [];
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return bodies.length === 1 ? new Response(JSON.stringify({ message: "maximum 1 items required" }), { status: 400 }) : new Response(JSON.stringify({ id: "ORD02", checkout_url: "https://mp.example/c" }), { status: 201 });
    });
    const links = createStorePaymentLinks(dbs.app.db, { clientId: "app", clientSecret: "s", key, fetch: fetchMock as unknown as typeof fetch });
    const r = await links.create(w.tenantId, { orderId, number: 7, items: [{ id: "v1", title: "Playera", quantity: 1, unitPriceCents: 10000 }], shippingCents: 5000, expiresAt: new Date(Date.now() + 24 * 3600_000) });
    expect(r).toMatchObject({ ok: true, url: "https://mp.example/c" });
    expect(bodies[1]).toMatchObject({ total_amount: "150.00", items: [{ title: "Pedido #7", quantity: 1, unit_price: "150.00" }] });
  });

  it("sin cuenta conectada no genera liga", async () => {
    const { w, orderId } = await seed();
    await dbs.owner.db.delete(paymentConnections).where(eq(paymentConnections.tenantId, w.tenantId));
    const links = createStorePaymentLinks(dbs.app.db, { clientId: "app", clientSecret: "s", key, fetch: vi.fn() as unknown as typeof fetch });
    expect(await links.create(w.tenantId, { orderId, number: 1, items: [], shippingCents: 0, expiresAt: new Date(Date.now() + 3600_000) })).toMatchObject({ ok: false, error: "not_connected" });
  });
});

describe("aviso de pago (Orders)", () => {
  it("orden pagada de la cuenta del negocio: marca pagado, descuenta piezas y confirma al cliente (una sola vez)", async () => {
    const { w, orderId, variantId, accountId } = await seed();
    const { deps, fetchMock } = mpWith(paidOrder(orderId, { user_id: Number(accountId) }));
    const r = await handleStoreOrderNotice(dbs.app.db, deps, { accountId, mpOrderId: "ORD01TEST" });
    expect(r).toMatchObject({ status: "paid", orderId, tenantId: w.tenantId });
    expect(fetchMock.mock.calls[0]![0]).toContain("/v1/orders/ORD01TEST");

    expect(await orderOf(w, orderId)).toMatchObject({ status: "paid", paymentId: "PAY01TEST", paymentStatus: "processed", stockShortage: true });
    expect(await stockOf(variantId)).toBe(0); // habia 2 y se vendieron 3: queda en 0 y se marca para revisar

    const [m] = await withTenant(dbs.app.db, { tenantId: w.tenantId }, (tx) => tx.select().from(messages).where(eq(messages.id, r.status === "paid" ? r.messageId! : "")));
    expect(m).toMatchObject({ direction: "out", status: "queued", conversationId: w.conversationId });
    expect(m!.body).toMatch(/Recibimos tu pago.*#1.*\$799\.00 MXN/);

    // Mercado Pago repite el aviso: no se descuenta dos veces.
    expect(await handleStoreOrderNotice(dbs.app.db, deps, { accountId, mpOrderId: "ORD01TEST" })).toMatchObject({ status: "ignored", reason: "already" });
    expect(await stockOf(variantId)).toBe(0);
  });

  it("ignora órdenes de otra cuenta, montos menores y las que aún no se pagan", async () => {
    const { w, orderId, variantId, accountId } = await seed();
    const other = mpWith(paidOrder(orderId, { user_id: 999 }));
    expect(await handleStoreOrderNotice(dbs.app.db, other.deps, { accountId, mpOrderId: "ORD01TEST" })).toMatchObject({ status: "ignored", reason: "other_account" });
    const short = mpWith(paidOrder(orderId, { user_id: Number(accountId), total_paid_amount: "10.00" }));
    expect(await handleStoreOrderNotice(dbs.app.db, short.deps, { accountId, mpOrderId: "ORD01TEST" })).toMatchObject({ status: "ignored", reason: "amount_mismatch" });
    const oxxo = mpWith(paidOrder(orderId, { user_id: Number(accountId), status: "action_required" }));
    expect(await handleStoreOrderNotice(dbs.app.db, oxxo.deps, { accountId, mpOrderId: "ORD01TEST" })).toMatchObject({ status: "updated", paymentStatus: "action_required" });
    expect(await orderOf(w, orderId)).toMatchObject({ status: "awaiting_payment", paymentStatus: "action_required" });
    expect(await stockOf(variantId)).toBe(2);
  });

  it("una cuenta que no está conectada, o una orden de otro negocio, no se toca", async () => {
    const a = await seed();
    const b = await seed();
    const { deps } = mpWith(paidOrder(a.orderId, { user_id: Number(b.accountId) }));
    // La cuenta de B recibe una orden que apunta a un pedido de A: no existe en B.
    expect(await handleStoreOrderNotice(dbs.app.db, deps, { accountId: b.accountId, mpOrderId: "ORD01TEST" })).toMatchObject({ status: "ignored", reason: "not_found" });
    expect(await orderOf(a.w, a.orderId)).toMatchObject({ status: "awaiting_payment" });
    expect(await handleStoreOrderNotice(dbs.app.db, deps, { accountId: "00000", mpOrderId: "ORD01TEST" })).toMatchObject({ status: "ignored", reason: "not_connected" });
  });
});

describe("panel de ventas", () => {
  it("guarda el envío en pesos y solo el dueño lo cambia", async () => {
    const { w } = await seed();
    expect(await saveStoreSalesSettings(dbs.app.db, w.agent, { shippingFee: "99" })).toMatchObject({ error: "forbidden" });
    expect(await saveStoreSalesSettings(dbs.app.db, w.owner, { shippingFee: "$99.50", freeShippingFrom: "1,200", paymentLinkHours: 72 })).toMatchObject({ ok: true });
    expect(await saveStoreSalesSettings(dbs.app.db, w.owner, { shippingFee: "gratis" })).toMatchObject({ error: "invalid" });
    const r = await getStoreSalesSettings(dbs.app.db, w.viewer, { mercadoPagoAvailable: true });
    expect(r).toMatchObject({ ok: true, settings: { shippingFeeCents: 9950, freeShippingFromCents: 120000, paymentLinkHours: 72, connection: { connected: true, status: "active" } } });
  });

  it("marcar pagado a mano descuenta piezas; cancelar solo aplica a pedidos sin pagar", async () => {
    const { w, orderId, variantId } = await seed();
    expect(await updateStoreOrder(dbs.app.db, w.viewer, orderId, { action: "mark_paid" })).toMatchObject({ error: "forbidden" });
    const paid = await updateStoreOrder(dbs.app.db, w.agent, orderId, { action: "mark_paid" });
    expect(paid).toMatchObject({ ok: true });
    expect(await orderOf(w, orderId)).toMatchObject({ status: "paid", paymentProvider: "manual" });
    expect(await stockOf(variantId)).toBe(0);
    expect(await updateStoreOrder(dbs.app.db, w.agent, orderId, { action: "cancel" })).toMatchObject({ error: "already_paid" });

    const list = await listStoreOrders(dbs.app.db, w.viewer);
    expect(list).toMatchObject({ ok: true, orders: [{ number: 1, status: "paid", items: [{ name: "Playera", quantity: 3 }] }] });
  });
});

describe("pago rechazado o vencido, y revisión manual", () => {
  const messagesOf = (w: World) => withTenant(dbs.app.db, { tenantId: w.tenantId }, (tx) => tx.select().from(messages).where(eq(messages.conversationId, w.conversationId)));

  it("si Mercado Pago rechaza el pago, el pedido sigue esperando y se le avisa UNA vez al cliente", async () => {
    const { w, orderId, accountId } = await seed();
    const { deps } = mpWith(paidOrder(orderId, { user_id: Number(accountId), status: "failed" }));
    const r = await handleStoreOrderNotice(dbs.app.db, deps, { accountId, mpOrderId: "ORD01TEST" });
    expect(r).toMatchObject({ status: "updated", paymentStatus: "failed", tenantId: w.tenantId });
    expect(await orderOf(w, orderId)).toMatchObject({ status: "awaiting_payment", paymentStatus: "failed" });
    const sent = (await messagesOf(w)).filter((m) => m.direction === "out");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toMatch(/No pudimos procesar el pago de tu pedido #1.*liga nueva/);
    // El aviso se repite: no se vuelve a mandar el mensaje.
    expect(await handleStoreOrderNotice(dbs.app.db, deps, { accountId, mpOrderId: "ORD01TEST" })).toMatchObject({ status: "updated", messageId: null });
    expect((await messagesOf(w)).filter((m) => m.direction === "out")).toHaveLength(1);
  });

  it("una liga vencida también se avisa, y un pago aún en proceso no", async () => {
    const a = await seed();
    const inProcess = mpWith(paidOrder(a.orderId, { user_id: Number(a.accountId), status: "processing" }));
    expect(await handleStoreOrderNotice(dbs.app.db, inProcess.deps, { accountId: a.accountId, mpOrderId: "ORD01TEST" })).toMatchObject({ status: "updated", messageId: null });
    expect((await messagesOf(a.w)).filter((m) => m.direction === "out")).toHaveLength(0);
    const expired = mpWith(paidOrder(a.orderId, { user_id: Number(a.accountId), status: "expired" }));
    expect(await handleStoreOrderNotice(dbs.app.db, expired.deps, { accountId: a.accountId, mpOrderId: "ORD01TEST" })).toMatchObject({ status: "updated", paymentStatus: "expired" });
    expect((await messagesOf(a.w)).filter((m) => m.direction === "out")[0]!.body).toMatch(/venció/);
  });

  it("«Revisar pago» consulta a Mercado Pago: solo quien administra, y solo pedidos con orden pendiente", async () => {
    const { w, orderId, accountId } = await seed();
    const { deps } = mpWith(paidOrder(orderId, { user_id: Number(accountId) }));
    expect(await refreshStoreOrderPayment(dbs.app.db, deps, w.viewer, orderId)).toMatchObject({ ok: false, error: "forbidden" });
    const r = await refreshStoreOrderPayment(dbs.app.db, deps, w.agent, orderId);
    expect(r).toMatchObject({ ok: true, result: { status: "paid", orderId } });
    expect(await orderOf(w, orderId)).toMatchObject({ status: "paid" });
    expect(await refreshStoreOrderPayment(dbs.app.db, deps, w.agent, orderId)).toMatchObject({ ok: false, error: "not_checkable" });
  });

  it("el revisor del worker encuentra los pedidos pendientes y los actualiza", async () => {
    const { w, orderId, accountId } = await seed();
    expect((await storeOrdersToCheck(dbs.app.db, 200)).some((j) => j.orderId === orderId && j.tenantId === w.tenantId)).toBe(true);
    const { deps } = mpWith(paidOrder(orderId, { user_id: Number(accountId) }));
    expect(await checkStoreOrderPayment(dbs.app.db, deps, w.tenantId, orderId)).toMatchObject({ status: "paid" });
    expect((await storeOrdersToCheck(dbs.app.db, 200)).some((j) => j.orderId === orderId)).toBe(false); // ya pagado: no se vuelve a revisar
    expect(await checkStoreOrderPayment(dbs.app.db, deps, w.tenantId, orderId)).toBeNull();
  });
});

describe("seguimiento del envío", () => {
  const outs = (w: World) => withTenant(dbs.app.db, { tenantId: w.tenantId }, async (tx) => (await tx.select().from(messages).where(eq(messages.conversationId, w.conversationId))).filter((m) => m.direction === "out"));
  async function paid() {
    const a = await seed();
    const { deps } = mpWith(paidOrder(a.orderId, { user_id: Number(a.accountId) }));
    await handleStoreOrderNotice(dbs.app.db, deps, { accountId: a.accountId, mpOrderId: "ORD01TEST" });
    return a;
  }

  it("marcar enviado guarda la guía, avisa al cliente con paquetería y liga, y solo se hace con pedidos pagados", async () => {
    const a = await seed();
    expect(await updateStoreOrder(dbs.app.db, a.w.agent, a.orderId, { action: "mark_shipped" })).toMatchObject({ ok: false, error: "wrong_status" }); // aún sin pagar
    const b = await paid();
    expect(await updateStoreOrder(dbs.app.db, b.w.viewer, b.orderId, { action: "mark_shipped" })).toMatchObject({ ok: false, error: "forbidden" });
    expect(await updateStoreOrder(dbs.app.db, b.w.agent, b.orderId, { action: "mark_shipped", trackingUrl: "no es una liga" })).toMatchObject({ ok: false, error: "invalid" });
    const r = await updateStoreOrder(dbs.app.db, b.w.agent, b.orderId, { action: "mark_shipped", carrier: "Estafeta", trackingNumber: "ABC123", trackingUrl: "https://rastreo.example/ABC123" });
    expect(r).toMatchObject({ ok: true });
    expect(await orderOf(b.w, b.orderId)).toMatchObject({ status: "shipped", carrier: "Estafeta", trackingNumber: "ABC123" });
    const sent = (await outs(b.w)).map((m) => m.body);
    expect(sent.some((t) => /va en camino/.test(t!) && /Estafeta/.test(t!) && /ABC123/.test(t!) && /rastreo\.example/.test(t!))).toBe(true);
  });

  it("corregir la guía de un pedido ya enviado no vuelve a avisar", async () => {
    const b = await paid();
    await updateStoreOrder(dbs.app.db, b.w.agent, b.orderId, { action: "mark_shipped" });
    const before = (await outs(b.w)).length;
    expect(await updateStoreOrder(dbs.app.db, b.w.agent, b.orderId, { action: "mark_shipped", carrier: "DHL", trackingNumber: "Z9" })).toMatchObject({ ok: true, messageId: null });
    expect(await orderOf(b.w, b.orderId)).toMatchObject({ status: "shipped", carrier: "DHL", trackingNumber: "Z9" });
    expect((await outs(b.w)).length).toBe(before);
  });

  it("marcar entregado avisa al cliente; desde pagado también sirve, y un cancelado no", async () => {
    const b = await paid();
    await updateStoreOrder(dbs.app.db, b.w.agent, b.orderId, { action: "mark_shipped" });
    expect(await updateStoreOrder(dbs.app.db, b.w.agent, b.orderId, { action: "mark_delivered" })).toMatchObject({ ok: true });
    expect(await orderOf(b.w, b.orderId)).toMatchObject({ status: "delivered" });
    expect((await outs(b.w)).some((m) => /ya fue entregado/.test(m.body!))).toBe(true);
    expect(await updateStoreOrder(dbs.app.db, b.w.agent, b.orderId, { action: "mark_shipped" })).toMatchObject({ ok: false, error: "wrong_status" });
    const c2 = await seed();
    await updateStoreOrder(dbs.app.db, c2.w.agent, c2.orderId, { action: "cancel" });
    expect(await updateStoreOrder(dbs.app.db, c2.w.agent, c2.orderId, { action: "mark_delivered" })).toMatchObject({ ok: false, error: "wrong_status" });
  });
});

describe("avisos al cliente: texto o plantilla, y recordatorio de pago", () => {
  const outs = (w: World) => withTenant(dbs.app.db, { tenantId: w.tenantId }, async (tx) => (await tx.select().from(messages).where(eq(messages.conversationId, w.conversationId))).filter((m) => m.direction === "out"));
  const approve = (w: World, name: string) => dbs.owner.db.insert(templates).values({ tenantId: w.tenantId, channelId: w.channelId, name, language: "es_MX", category: "utility", components: {}, status: "approved" });
  const setWindow = (w: World, lastInboundAt: Date) => dbs.owner.db.update(conversations).set({ lastInboundAt }).where(eq(conversations.id, w.conversationId));
  const payNow = async (a: Awaited<ReturnType<typeof seed>>) => {
    const { deps } = mpWith(paidOrder(a.orderId, { user_id: Number(a.accountId) }));
    return handleStoreOrderNotice(dbs.app.db, deps, { accountId: a.accountId, mpOrderId: "ORD01TEST" });
  };

  it("dentro de la ventana de 24 h va texto libre", async () => {
    const a = await seed();
    await setWindow(a.w, new Date());
    await approve(a.w, STORE_TEMPLATES.paid.name); // aunque exista la plantilla, dentro de la ventana no hace falta
    await payNow(a);
    const [m] = await outs(a.w);
    expect(m).toMatchObject({ type: "text" });
    expect(m!.body).toMatch(/Recibimos tu pago|Recibimos/i);
  });

  it("fuera de la ventana usa la plantilla aprobada, con el nombre, el pedido y el negocio", async () => {
    const a = await seed();
    await setWindow(a.w, new Date(Date.now() - 3 * 86_400_000));
    await approve(a.w, STORE_TEMPLATES.paid.name);
    await payNow(a);
    const [m] = await outs(a.w);
    expect(m).toMatchObject({ type: "template" });
    const t = decodeTemplateMessage(m!.body);
    expect(t).toMatchObject({ name: "pedido_pagado", language: "es_MX" });
    expect(t!.params[1]).toBe("1");
    expect(t!.text).toMatch(/pedido #1/);
  });

  it("fuera de la ventana y sin plantilla aprobada queda el texto (el envío lo marcará como fuera de ventana)", async () => {
    const a = await seed();
    await setWindow(a.w, new Date(Date.now() - 3 * 86_400_000));
    await payNow(a);
    expect((await outs(a.w))[0]).toMatchObject({ type: "text" });
  });

  it("el aviso de envío fuera de la ventana lleva paquetería, guía y rastreo en la plantilla", async () => {
    const a = await seed();
    await payNow(a);
    await setWindow(a.w, new Date(Date.now() - 3 * 86_400_000));
    await approve(a.w, STORE_TEMPLATES.shipped.name);
    await updateStoreOrder(dbs.app.db, a.w.agent, a.orderId, { action: "mark_shipped", carrier: "Estafeta", trackingNumber: "ABC123", trackingUrl: "https://rastreo.example/ABC123" });
    const shipped = (await outs(a.w)).find((m) => m.type === "template");
    const t = decodeTemplateMessage(shipped!.body);
    expect(t).toMatchObject({ name: "pedido_enviado" });
    expect(t!.params.slice(3)).toEqual(["Estafeta", "ABC123", "https://rastreo.example/ABC123"]);
  });

  it("recuerda el pago UNA vez, pasadas las horas del negocio, con la liga", async () => {
    const a = await seed();
    const mine = async () => (await storeOrdersToRemind(dbs.app.db, 500)).some((j) => j.orderId === a.orderId);
    expect(await mine()).toBe(false); // recién creado: todavía no toca
    await dbs.owner.db.update(storeOrders).set({ createdAt: new Date(Date.now() - 4 * 3_600_000) }).where(eq(storeOrders.id, a.orderId));
    expect(await mine()).toBe(true);
    await setWindow(a.w, new Date());
    expect(await remindStoreOrderPayment(dbs.app.db, a.w.tenantId, a.orderId)).toMatchObject({ status: "sent" });
    const [m] = await outs(a.w);
    expect(m!.body).toMatch(/sigue esperando tu pago/);
    expect(m!.body).toContain("https://mp.example/pay");
    expect(await mine()).toBe(false);
    expect(await remindStoreOrderPayment(dbs.app.db, a.w.tenantId, a.orderId)).toMatchObject({ status: "skipped", reason: "not_pending" });
    expect(await outs(a.w)).toHaveLength(1);
  });

  it("no recuerda si el negocio lo apagó (0 horas), si ya venció la liga o si el cliente pidió no recibir mensajes", async () => {
    const off = await seed();
    await dbs.owner.db.insert(storeSettings).values({ tenantId: off.w.tenantId, paymentReminderHours: 0 });
    await dbs.owner.db.update(storeOrders).set({ createdAt: new Date(Date.now() - 4 * 3_600_000) }).where(eq(storeOrders.id, off.orderId));
    const expired = await seed();
    await dbs.owner.db.update(storeOrders).set({ createdAt: new Date(Date.now() - 4 * 3_600_000), paymentExpiresAt: new Date(Date.now() + 30 * 60_000) }).where(eq(storeOrders.id, expired.orderId));
    const due = (await storeOrdersToRemind(dbs.app.db, 500)).map((j) => j.orderId);
    expect(due).not.toContain(off.orderId);
    expect(due).not.toContain(expired.orderId);

    const optedOut = await seed();
    await dbs.owner.db.update(storeOrders).set({ createdAt: new Date(Date.now() - 4 * 3_600_000) }).where(eq(storeOrders.id, optedOut.orderId));
    await dbs.owner.db.update(contacts).set({ optedOutAt: new Date() }).where(eq(contacts.id, optedOut.w.contactId));
    expect(await remindStoreOrderPayment(dbs.app.db, optedOut.w.tenantId, optedOut.orderId)).toMatchObject({ status: "skipped", reason: "opted_out" });
    expect(await outs(optedOut.w)).toHaveLength(0);
  });
});
