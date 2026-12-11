import { contactAddresses, contacts, paymentConnections, storeOrderItems, storeOrders, storeProducts, storeSettings, storeVariants, tenants, withTenant } from "@empleado/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadTurnContext, runTool, shippingFor, type PaymentLinkInput, type PaymentLinks, type TurnContext } from "../src";
import { NOW, dropWorld, makeWorld, openDbs, type Handles, type World } from "./helpers";

let dbs: Handles;
const worlds: World[] = [];
beforeAll(() => {
  dbs = openDbs();
});
afterAll(async () => {
  for (const w of worlds) await dropWorld(dbs.owner, w);
  await dbs.app.close();
  await dbs.owner.close();
});

interface Seeded {
  w: World;
  negroM: string;
  negroL: string;
}

async function seed(options: { address?: boolean; connected?: boolean; shipping?: { fee: number; freeFrom: number | null } } = {}): Promise<Seeded> {
  const w = await makeWorld(dbs.owner, { contactName: "Laura" });
  worlds.push(w);
  const db = dbs.owner.db;
  await db.update(tenants).set({ vertical: "tienda" }).where(eq(tenants.id, w.tenantId));
  await db.update(contacts).set({ displayName: "Laura Pérez", phoneE164: "+529991234567" }).where(eq(contacts.id, w.contactId));
  const [p] = await db.insert(storeProducts).values({ tenantId: w.tenantId, name: "Playera", priceCents: 34990, optionNames: ["Color", "Talla"] }).returning();
  const [m, l] = await db
    .insert(storeVariants)
    .values([
      { tenantId: w.tenantId, productId: p!.id, optionValues: ["Negro", "M"], stock: 3 },
      { tenantId: w.tenantId, productId: p!.id, optionValues: ["Negro", "L"], stock: 0 },
    ])
    .returning();
  if (options.address !== false) {
    await db.insert(contactAddresses).values({ tenantId: w.tenantId, contactId: w.contactId, street: "Calle 60", extNumber: "491", neighborhood: "Centro", city: "Mérida", isDefault: true, latitude: 20.97, longitude: -89.62 });
  }
  if (options.connected !== false) {
    await db.insert(paymentConnections).values({ tenantId: w.tenantId, accountId: "123", accessTokenEnc: Buffer.from("x") });
  }
  if (options.shipping) await db.insert(storeSettings).values({ tenantId: w.tenantId, shippingFeeCents: options.shipping.fee, freeShippingFromCents: options.shipping.freeFrom });
  return { w, negroM: m!.id, negroL: l!.id };
}

class FakePayments implements PaymentLinks {
  calls: PaymentLinkInput[] = [];
  fail = false;
  async create(_tenantId: string, input: PaymentLinkInput) {
    this.calls.push(input);
    if (this.fail) return { ok: false as const, error: "provider_error" as const };
    return { ok: true as const, url: `https://mp.example/pay/${this.calls.length}`, preferenceId: `pref-${this.calls.length}` };
  }
}

const ctxOf = async (w: World, payments?: PaymentLinks): Promise<TurnContext> => {
  const ctx = await loadTurnContext(dbs.app.db, w.tenantId, w.conversationId, { now: NOW });
  return payments ? { ...ctx, payments } : ctx;
};
const call = (name: string, args: unknown, ctx: TurnContext) => runTool(name, JSON.stringify(args), ctx).then((r) => r.result as Record<string, any>);
const orders = (w: World) => withTenant(dbs.app.db, { tenantId: w.tenantId }, (tx) => tx.select().from(storeOrders));

/** Pide el resumen y confirma en el siguiente mensaje del cliente, como en una conversación real. */
async function order(s: Seeded, args: Record<string, unknown>, payments?: PaymentLinks) {
  const ctx = await ctxOf(s.w, payments);
  const summary = await call("crear_pedido_tienda", args, ctx);
  if (!summary.requiere_confirmacion) return { summary, result: summary, ctx };
  ctx.inboundCount += 1;
  return { summary, result: await call("crear_pedido_tienda", { ...args, confirmado: true }, ctx), ctx };
}

describe("envío", () => {
  it("cobra el envío fijo salvo desde el monto de envío gratis", () => {
    expect(shippingFor({ shippingFeeCents: 9900, freeShippingFromCents: 100000, paymentLinkHours: 48 }, 50000)).toBe(9900);
    expect(shippingFor({ shippingFeeCents: 9900, freeShippingFromCents: 100000, paymentLinkHours: 48 }, 100000)).toBe(0);
    expect(shippingFor({ shippingFeeCents: 9900, freeShippingFromCents: null, paymentLinkHours: 48 }, 900000)).toBe(9900);
  });
});

describe("crear_pedido_tienda", () => {
  it("resume con precios y envío del sistema, y al confirmar crea el pedido con su liga de pago", async () => {
    const s = await seed({ shipping: { fee: 9900, freeFrom: null } });
    const payments = new FakePayments();
    const { summary, result } = await order(s, { articulos: [{ variante_id: s.negroM, cantidad: 2 }] }, payments);
    expect(summary.requiere_confirmacion).toBe(true);
    expect(summary.resumen).toMatch(/2 × Playera \(Negro \/ M\) \$699\.80 MXN.*envío \$99 MXN.*Total \$798\.80 MXN.*Calle 60 491, col\. Centro, Mérida/);
    expect(result).toMatchObject({ ok: true, pedido: "#1", liga_de_pago: "https://mp.example/pay/1" });

    const [o] = await orders(s.w);
    expect(o).toMatchObject({ number: 1, status: "awaiting_payment", subtotalCents: 69980, shippingCents: 9900, totalCents: 79880, paymentUrl: "https://mp.example/pay/1", customerName: "Laura Pérez", latitude: 20.97 });
    expect(payments.calls[0]).toMatchObject({ orderId: o!.id, shippingCents: 9900, items: [{ title: "Playera · Negro / M", quantity: 2, unitPriceCents: 34990 }] });
    // Las existencias NO se tocan hasta que se paga.
    const [v] = await dbs.owner.db.select().from(storeVariants).where(eq(storeVariants.id, s.negroM));
    expect(v!.stock).toBe(3);
  });

  it("una confirmación repetida devuelve el mismo pedido con su liga", async () => {
    const s = await seed();
    const payments = new FakePayments();
    const args = { articulos: [{ variante_id: s.negroM, cantidad: 1 }] };
    const { ctx } = await order(s, args, payments);
    ctx.inboundCount += 1;
    const again = await call("crear_pedido_tienda", args, ctx);
    ctx.inboundCount += 1;
    const repeated = await call("crear_pedido_tienda", { ...args, confirmado: true }, ctx);
    expect(again.requiere_confirmacion).toBe(true);
    expect(repeated).toMatchObject({ pedido: "#1", liga_de_pago: "https://mp.example/pay/1" });
    expect(await orders(s.w)).toHaveLength(1);
  });

  it("no vende lo agotado ni más piezas de las que hay", async () => {
    const s = await seed();
    expect((await order(s, { articulos: [{ variante_id: s.negroL, cantidad: 1 }] })).result).toMatchObject({ error: "agotado" });
    expect((await order(s, { articulos: [{ variante_id: s.negroM, cantidad: 4 }] })).result).toMatchObject({ error: "sin_existencias_suficientes", disponibles: 3 });
    expect(await orders(s.w)).toHaveLength(0);
  });

  it("aparta las piezas mientras la liga está vigente: no se ofrecen a otros, y se liberan al vencer o cancelar", async () => {
    const s = await seed();
    const pay = new FakePayments();
    expect((await order(s, { articulos: [{ variante_id: s.negroM, cantidad: 2 }] }, pay)).result).toMatchObject({ pedido: "#1" });

    // Había 3 y hay 2 apartadas: al catálogo le quedan 1.
    const search = await call("buscar_productos", { busqueda: "playera" }, await ctxOf(s.w, pay));
    expect(JSON.stringify(search)).toMatch(/"quedan":1/);
    // Otro pedido por 2 ya no alcanza (aunque en el sistema siga habiendo 3).
    expect((await order(s, { articulos: [{ variante_id: s.negroM, cantidad: 3 }] }, pay)).result).toMatchObject({ error: "sin_existencias_suficientes", disponibles: 1 });
    expect((await order(s, { articulos: [{ variante_id: s.negroM, cantidad: 1 }] }, pay)).result).toMatchObject({ pedido: "#2" });
    expect((await order(s, { articulos: [{ variante_id: s.negroM, cantidad: 1, }], notas: "otro" }, pay)).result).toMatchObject({ error: "agotado" });

    // La liga del primer pedido vence: sus piezas vuelven a estar disponibles.
    await dbs.owner.db.update(storeOrders).set({ paymentExpiresAt: new Date(NOW.getTime() - 60_000) }).where(eq(storeOrders.number, 1));
    expect((await order(s, { articulos: [{ variante_id: s.negroM, cantidad: 2 }], notas: "ya hay" }, pay)).result).toMatchObject({ pedido: "#3" });
    // Cancelar libera igual.
    await dbs.owner.db.update(storeOrders).set({ status: "cancelled" }).where(eq(storeOrders.number, 3));
    expect((await order(s, { articulos: [{ variante_id: s.negroM, cantidad: 2 }], notas: "otra vez" }, pay)).result).toMatchObject({ pedido: "#4" });
  });

  it("la confirmación repetida del mismo cliente no choca con sus propias piezas apartadas", async () => {
    const s = await seed();
    const pay = new FakePayments();
    const first = await order(s, { articulos: [{ variante_id: s.negroM, cantidad: 3 }] }, pay);
    expect(first.result).toMatchObject({ pedido: "#1" });
    const again = await order(s, { articulos: [{ variante_id: s.negroM, cantidad: 3 }] }, pay);
    expect(again.result).toMatchObject({ pedido: "#1", liga_de_pago: "https://mp.example/pay/1" });
    expect(await orders(s.w)).toHaveLength(1);
  });

  it("sin dirección pide resolverla primero", async () => {
    const s = await seed({ address: false });
    expect((await order(s, { articulos: [{ variante_id: s.negroM, cantidad: 1 }] })).result).toMatchObject({ error: "sin_direccion" });
  });

  it("sin Mercado Pago conectado (o si falla la liga) registra el pedido y pide pasarlo al equipo", async () => {
    const s = await seed({ connected: false });
    const { summary, result } = await order(s, { articulos: [{ variante_id: s.negroM, cantidad: 1 }] }, new FakePayments());
    expect(summary.resumen).toMatch(/El equipo te confirma cómo pagar/);
    expect(result).toMatchObject({ ok: true, pedido: "#1" });
    expect(result.liga_de_pago).toBeUndefined();
    expect(result.instruccion).toMatch(/escalar_a_humano/);

    const s2 = await seed();
    const failing = new FakePayments();
    failing.fail = true;
    expect((await order(s2, { articulos: [{ variante_id: s2.negroM, cantidad: 1 }] }, failing)).result).toMatchObject({ ok: true, error_liga: true });
  });

  it("liga_de_pago regresa la liga vigente y genera otra si ya venció", async () => {
    const s = await seed();
    const payments = new FakePayments();
    await order(s, { articulos: [{ variante_id: s.negroM, cantidad: 1 }] }, payments);
    expect(await call("liga_de_pago", {}, await ctxOf(s.w, payments))).toMatchObject({ pedido: "#1", liga_de_pago: "https://mp.example/pay/1" });
    await dbs.owner.db.update(storeOrders).set({ paymentExpiresAt: new Date(NOW.getTime() - 1000) });
    expect(await call("liga_de_pago", {}, await ctxOf(s.w, payments))).toMatchObject({ liga_de_pago: "https://mp.example/pay/2" });
    const items = await withTenant(dbs.app.db, { tenantId: s.w.tenantId }, (tx) => tx.select().from(storeOrderItems));
    expect(items).toHaveLength(1);
  });
});

describe("estado_pedido_tienda", () => {
  it("sin pedidos lo dice; con pedido enviado devuelve paquetería, guía y rastreo", async () => {
    const s = await seed();
    expect(await call("estado_pedido_tienda", {}, await ctxOf(s.w))).toMatchObject({ error: "sin_pedidos" });
    const pay = new FakePayments();
    await order(s, { articulos: [{ variante_id: s.negroM, cantidad: 1 }] }, pay);
    expect((await call("estado_pedido_tienda", {}, await ctxOf(s.w))).pedidos[0]).toMatchObject({ pedido: "#1", estado: "esperando pago" });
    await dbs.owner.db.update(storeOrders).set({ status: "shipped", paidAt: NOW, shippedAt: NOW, carrier: "Estafeta", trackingNumber: "ABC123", trackingUrl: "https://rastreo.example/ABC123" }).where(eq(storeOrders.number, 1));
    expect((await call("estado_pedido_tienda", {}, await ctxOf(s.w))).pedidos[0]).toMatchObject({ estado: "enviado, va en camino", paqueteria: "Estafeta", guia: "ABC123", rastreo: "https://rastreo.example/ABC123" });
  });
});
