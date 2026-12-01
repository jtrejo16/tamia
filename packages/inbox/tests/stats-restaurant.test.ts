import { orderItems, orders, reservations, tenants } from "@empleado/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getStats } from "../src";
import { NOW, dropWorld, makeWorld, openDbs, type Dbs, type World } from "./helpers";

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

const D = 86_400_000;
const at = (offsetMs: number) => new Date(NOW.getTime() + offsetMs);
let seq = 0;

async function restaurant(modules: string[] | null = null) {
  const w = await makeWorld(dbs.owner);
  worlds.push(w);
  await dbs.owner.db.update(tenants).set({ vertical: "taqueria", profile: modules ? { modules } : {} }).where(eq(tenants.id, w.tenantId));
  return w;
}

async function order(
  w: World,
  o: { at: Date; status?: "new" | "preparing" | "ready" | "on_the_way" | "delivered" | "cancelled"; total?: number; fee?: number; mode?: "pickup" | "delivery"; channel?: string; readyAfterMin?: number; items?: Array<[string, number]> },
) {
  const [row] = await dbs.owner.db
    .insert(orders)
    .values({
      tenantId: w.tenantId,
      number: ++seq,
      contactId: w.contactId,
      channel: o.channel ?? "whatsapp",
      customerName: "X",
      paymentMethod: "efectivo",
      subtotalCents: (o.total ?? 10000) - (o.fee ?? 0),
      deliveryFeeCents: o.fee ?? 0,
      totalCents: o.total ?? 10000,
      status: o.status ?? "delivered",
      mode: o.mode ?? "pickup",
      createdAt: o.at,
      updatedAt: o.at,
      readyAt: o.readyAfterMin !== undefined ? new Date(o.at.getTime() + o.readyAfterMin * 60_000) : null,
    })
    .returning();
  for (const [i, [name, quantity]] of (o.items ?? [["Taco al pastor", 1]]).entries()) {
    await dbs.owner.db.insert(orderItems).values({ tenantId: w.tenantId, orderId: row!.id, name, unitPriceCents: 2000, quantity, lineTotalCents: 2000 * quantity, sortOrder: i });
  }
}

async function reservation(w: World, r: { startsAt: Date; status?: "confirmed" | "seated" | "completed" | "cancelled" | "no_show"; party?: number; createdBy?: "bot" | "panel"; createdAt?: Date }) {
  await dbs.owner.db.insert(reservations).values({
    tenantId: w.tenantId,
    number: ++seq,
    contactId: w.contactId,
    channel: "whatsapp",
    customerName: "X",
    partySize: r.party ?? 4,
    startsAt: r.startsAt,
    endsAt: new Date(r.startsAt.getTime() + 90 * 60_000),
    status: r.status ?? "completed",
    createdBy: r.createdBy ?? "bot",
    ...(r.createdAt ? { createdAt: r.createdAt } : {}),
  });
}

describe("estadisticas de un restaurante", () => {
  it("se identifica por sus modulos (para que la pantalla hable de pedidos y reservaciones)", async () => {
    const r = await restaurant();
    expect((await getStats(dbs.app.db, r.owner, { days: 30, now: NOW })).modules).toEqual(["restaurante"]);
    const dental = await makeWorld(dbs.owner);
    worlds.push(dental);
    expect((await getStats(dbs.app.db, dental.owner, { days: 30, now: NOW })).modules).toEqual(["citas"]);
    const both = await restaurant(["citas", "restaurante"]);
    expect((await getStats(dbs.app.db, both.owner, { days: 30, now: NOW })).modules).toEqual(["citas", "restaurante"]);
  });

  it("pedidos: cuenta, ventas sin cancelados, ticket, envios, domicilio, tiempo de preparacion y resultados", async () => {
    const w = await restaurant();
    await order(w, { at: at(-1 * D), status: "delivered", total: 11200, fee: 3000, mode: "delivery", readyAfterMin: 20, items: [["Taco al pastor", 3], ["Agua de horchata", 1]] });
    await order(w, { at: at(-2 * D), status: "delivered", total: 5000, readyAfterMin: 10, items: [["Taco al pastor", 2]] });
    await order(w, { at: at(-3 * D), status: "ready", total: 3000, channel: "voice", readyAfterMin: 30, items: [["Gringa", 1]] });
    await order(w, { at: at(-4 * D), status: "new", total: 2000, items: [["Gringa", 1]] });
    await order(w, { at: at(-5 * D), status: "cancelled", total: 99900, items: [["Alambre", 9]] });
    await order(w, { at: at(-40 * D), status: "delivered", total: 7000 }); // fuera del periodo de 30 dias
    const s = await getStats(dbs.app.db, w.owner, { days: 30, now: NOW });
    expect(s.orders).toMatchObject({ created: 5, delivered: 2, cancelled: 1, open: 2, delivery: 1, pickup: 4, cancelRate: 0.2 });
    expect(s.orders.sales).toBe(212); // 112 + 50 + 30 + 20, sin el cancelado
    expect(s.orders.avgTicket).toBe(53); // 212 / 4
    expect(s.orders.deliveryFees).toBe(30);
    expect(s.orders.medianPrepMinutes).toBe(20); // 10, 20 y 30
    expect(s.orders.outcomes).toEqual({ new: 1, preparing: 0, ready: 1, onTheWay: 0, delivered: 2, cancelled: 1 });
    expect(s.orders.byChannel).toEqual([{ channel: "whatsapp", count: 4 }, { channel: "voice", count: 1 }]);
    // Platillos mas pedidos: sin contar el pedido cancelado.
    expect(s.orders.topDishes).toEqual([{ name: "Taco al pastor", count: 5 }, { name: "Gringa", count: 2 }, { name: "Agua de horchata", count: 1 }]);
    expect(s.orders.byWeekday.reduce((a, b) => a + b, 0)).toBe(4);
    expect(s.orders.byHour.reduce((a, b) => a + b, 0)).toBe(4);
    expect(s.headline.ordersCreated).toEqual({ value: 5, previous: 1 }); // el de hace 40 dias cae en el periodo anterior
  });

  it("reservaciones: altas por el asistente o a mano, resultados, comensales, no llegan y proximas", async () => {
    const w = await restaurant();
    await reservation(w, { startsAt: at(-2 * D), status: "completed", party: 4, createdBy: "bot", createdAt: at(-5 * D) });
    await reservation(w, { startsAt: at(-3 * D), status: "completed", party: 6, createdBy: "bot", createdAt: at(-6 * D) });
    await reservation(w, { startsAt: at(-4 * D), status: "no_show", party: 2, createdBy: "panel", createdAt: at(-7 * D) });
    await reservation(w, { startsAt: at(-5 * D), status: "cancelled", party: 10, createdBy: "bot", createdAt: at(-8 * D) });
    await reservation(w, { startsAt: at(2 * D), status: "confirmed", party: 5, createdBy: "bot", createdAt: at(-1 * D) });
    await reservation(w, { startsAt: at(3 * D), status: "confirmed", party: 3, createdBy: "panel", createdAt: at(-1 * D) });
    await reservation(w, { startsAt: at(20 * D), status: "confirmed", party: 8, createdAt: at(-1 * D) }); // despues de 7 dias
    const s = await getStats(dbs.app.db, w.owner, { days: 30, now: NOW });
    expect(s.reservations).toMatchObject({ created: 7, byAssistant: 5, manual: 2 });
    expect(s.reservations.assistantShare).toBeCloseTo(5 / 7);
    // Resultados de las que tienen fecha dentro del periodo (los 30 dias hasta NOW): la futura no entra.
    expect(s.reservations.outcomes).toEqual({ confirmed: 0, seated: 0, completed: 2, cancelled: 1, noShow: 1 });
    expect(s.reservations.noShowRate).toBeCloseTo(1 / 3); // 1 de (2 completadas + 1 no llego)
    expect(s.reservations.cancelRate).toBeCloseTo(1 / 4);
    expect(s.reservations.covers).toBe(12); // 4 + 6 + 2, sin la cancelada
    expect(s.reservations.avgParty).toBeCloseTo(4);
    expect(s.reservations.upcoming7d).toBe(2);
    expect(s.reservations.upcomingCovers7d).toBe(8);
    expect(s.reservations.byWeekday.reduce((a, b) => a + b, 0)).toBe(3);
    expect(s.headline.reservationsCreated.value).toBe(7);
  });

  it("un negocio sin pedidos ni reservaciones lo muestra en cero (sin errores) y no mezcla negocios", async () => {
    const empty = await restaurant();
    const s = await getStats(dbs.app.db, empty.owner, { days: 7, now: NOW });
    expect(s.orders).toMatchObject({ created: 0, sales: 0, avgTicket: null, medianPrepMinutes: null, cancelRate: null, topDishes: [] });
    expect(s.reservations).toMatchObject({ created: 0, covers: 0, avgParty: null, noShowRate: null, upcoming7d: 0 });
    const other = await restaurant();
    await order(other, { at: at(-1 * D) });
    await reservation(other, { startsAt: at(-1 * D) });
    const again = await getStats(dbs.app.db, empty.owner, { days: 7, now: NOW });
    expect(again.orders.created).toBe(0);
    expect(again.reservations.created).toBe(0);
  });
});
