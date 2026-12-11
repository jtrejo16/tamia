import { messages, paymentConnections, storeOrderItems, storeOrders, storeProducts, storeVariants, tenants, withTenant } from "@empleado/db";
import { encryptSecret } from "@empleado/shared";
import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildMercadoPagoAuthUrl, getStoreSalesSettings, handleStorePaymentNotice, listStoreOrders, saveStoreSalesSettings, updateStoreOrder, type MercadoPagoAppDeps } from "../src";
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

/** Fetch falso de Mercado Pago: responde el pago que se le diga. */
function mpWith(payment: Record<string, unknown>) {
  const fetchMock = vi.fn(async (url: string) => {
    if (url.includes("/v1/payments/")) return new Response(JSON.stringify(payment), { status: 200 });
    return new Response("{}", { status: 404 });
  });
  const deps: MercadoPagoAppDeps = { clientId: "app", clientSecret: "secret", key, fetch: fetchMock as unknown as typeof fetch };
  return { deps, fetchMock };
}

async function seed(): Promise<{ w: World; orderId: string; variantId: string }> {
  const w = await makeWorld(dbs.owner);
  worlds.push(w);
  const db = dbs.owner.db;
  await db.update(tenants).set({ vertical: "tienda" }).where(eq(tenants.id, w.tenantId));
  await db.insert(paymentConnections).values({ tenantId: w.tenantId, accountId: "777", accessTokenEnc: encryptSecret("APP_USR-token", key, `mp:${w.tenantId}`) });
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
      paymentUrl: "https://mp.example/pay",
    })
    .returning();
  await db.insert(storeOrderItems).values({ tenantId: w.tenantId, orderId: o!.id, productId: p!.id, variantId: v!.id, name: "Playera", unitPriceCents: 35000, quantity: 3 });
  return { w, orderId: o!.id, variantId: v!.id };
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

describe("aviso de pago", () => {
  it("pago aprobado de la cuenta del negocio: marca pagado, descuenta piezas y confirma al cliente (una sola vez)", async () => {
    const { w, orderId, variantId } = await seed();
    const { deps, fetchMock } = mpWith({ id: 555, status: "approved", external_reference: orderId, collector_id: 777, transaction_amount: 799, currency_id: "MXN" });
    const r = await handleStorePaymentNotice(dbs.app.db, deps, { tenantId: w.tenantId, paymentId: "555" });
    expect(r).toMatchObject({ status: "paid", orderId });
    expect(fetchMock.mock.calls[0]![0]).toContain("/v1/payments/555");

    const o = await orderOf(w, orderId);
    expect(o).toMatchObject({ status: "paid", paymentId: "555", paymentStatus: "approved", stockShortage: true });
    expect(await stockOf(variantId)).toBe(0); // habia 2 y se vendieron 3: queda en 0 y se marca para revisar

    const [m] = await withTenant(dbs.app.db, { tenantId: w.tenantId }, (tx) => tx.select().from(messages).where(eq(messages.id, r.status === "paid" ? r.messageId! : "")));
    expect(m).toMatchObject({ direction: "out", status: "queued", conversationId: w.conversationId });
    expect(m!.body).toMatch(/Recibimos tu pago.*#1.*\$799\.00 MXN/);

    // Mercado Pago repite el aviso: no se descuenta dos veces.
    expect(await handleStorePaymentNotice(dbs.app.db, deps, { tenantId: w.tenantId, paymentId: "555" })).toMatchObject({ status: "ignored", reason: "already" });
    expect(await stockOf(variantId)).toBe(0);
  });

  it("ignora pagos de otra cuenta, montos menores y pagos no aprobados", async () => {
    const { w, orderId, variantId } = await seed();
    const other = mpWith({ id: 1, status: "approved", external_reference: orderId, collector_id: 999, transaction_amount: 799 });
    expect(await handleStorePaymentNotice(dbs.app.db, other.deps, { tenantId: w.tenantId, paymentId: "1" })).toMatchObject({ status: "ignored", reason: "other_account" });
    const short = mpWith({ id: 2, status: "approved", external_reference: orderId, collector_id: 777, transaction_amount: 10 });
    expect(await handleStorePaymentNotice(dbs.app.db, short.deps, { tenantId: w.tenantId, paymentId: "2" })).toMatchObject({ status: "ignored", reason: "amount_mismatch" });
    const oxxo = mpWith({ id: 3, status: "pending", external_reference: orderId, collector_id: 777, transaction_amount: 799 });
    expect(await handleStorePaymentNotice(dbs.app.db, oxxo.deps, { tenantId: w.tenantId, paymentId: "3" })).toMatchObject({ status: "updated", paymentStatus: "pending" });
    expect(await orderOf(w, orderId)).toMatchObject({ status: "awaiting_payment", paymentStatus: "pending" });
    expect(await stockOf(variantId)).toBe(2);
  });

  it("un pedido de otro negocio no se toca", async () => {
    const a = await seed();
    const b = await seed();
    const { deps } = mpWith({ id: 9, status: "approved", external_reference: a.orderId, collector_id: 777, transaction_amount: 799 });
    expect(await handleStorePaymentNotice(dbs.app.db, deps, { tenantId: b.w.tenantId, paymentId: "9" })).toMatchObject({ status: "ignored", reason: "not_found" });
    expect(await orderOf(a.w, a.orderId)).toMatchObject({ status: "awaiting_payment" });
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
