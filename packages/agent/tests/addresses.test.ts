import { contactAddresses, messages, tenants, withTenant } from "@empleado/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { formatAddress, loadTurnContext, parseGoogle, parseLocationBody, parseNominatim, runTool, type TurnContext } from "../src";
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

async function store(): Promise<World> {
  const w = await makeWorld(dbs.owner, { contactName: "Laura" });
  worlds.push(w);
  await dbs.owner.db.update(tenants).set({ vertical: "tienda" }).where(eq(tenants.id, w.tenantId));
  return w;
}

/** Simula que el cliente mando su ubicacion por WhatsApp (asi la guarda el procesador de entrada). */
async function shareLocation(w: World, at = new Date(NOW.getTime() - 60_000)) {
  await dbs.owner.db.insert(messages).values({
    tenantId: w.tenantId,
    conversationId: w.conversationId,
    channelId: w.channelId,
    direction: "in",
    sender: "contact",
    type: "location",
    body: "Ubicación compartida · (20.9754, -89.6169)",
    createdAt: at,
  });
}

const geocoder = async () => ({ street: "Calle 60", extNumber: "491", neighborhood: "Centro", city: "Mérida", state: "Yucatán", postalCode: "97000" });
const ctxOf = async (w: World, withGeo = true): Promise<TurnContext> => {
  const ctx = await loadTurnContext(dbs.app.db, w.tenantId, w.conversationId, { now: NOW });
  return withGeo ? { ...ctx, geocoder } : ctx;
};
const call = (name: string, args: unknown, ctx: TurnContext) => runTool(name, JSON.stringify(args), ctx).then((r) => r.result as Record<string, any>);
const saved = (w: World) => withTenant(dbs.app.db, { tenantId: w.tenantId }, (tx) => tx.select().from(contactAddresses).where(eq(contactAddresses.contactId, w.contactId)));

const casa = { calle: "Calle 60", numero_exterior: "491", numero_interior: "B", colonia: "Centro", ciudad: "Mérida", estado: "Yucatán", codigo_postal: "97000", referencias: "Portón verde" };

/** Pide el resumen y confirma en un turno posterior, como en una conversacion real. */
async function saveConfirmed(w: World, args: Record<string, unknown>) {
  const ctx = await ctxOf(w);
  const summary = await call("guardar_direccion", args, ctx);
  ctx.inboundCount += 1;
  return { summary, result: await call("guardar_direccion", { ...args, confirmado: true }, ctx) };
}

describe("leer la ubicación", () => {
  it("saca coordenadas, lugar y dirección del texto guardado", () => {
    expect(parseLocationBody("Ubicación compartida · (20.9754, -89.6169)")).toEqual({ latitude: 20.9754, longitude: -89.6169 });
    expect(parseLocationBody("Ubicación compartida · Oxxo Centro · Calle 60 491 · (20.97, -89.61)")).toEqual({ latitude: 20.97, longitude: -89.61, name: "Oxxo Centro", address: "Calle 60 491" });
    expect(parseLocationBody("hola")).toBeNull();
    expect(parseLocationBody("Ubicación compartida · (120, 10)")).toBeNull();
  });

  it("entiende las respuestas de Google y de OpenStreetMap", () => {
    expect(
      parseGoogle({
        results: [
          {
            formatted_address: "C. 60 491, Centro, 97000 Mérida, Yuc., México",
            address_components: [
              { long_name: "491", types: ["street_number"] },
              { long_name: "Calle 60", types: ["route"] },
              { long_name: "Centro", types: ["sublocality_level_1", "sublocality"] },
              { long_name: "Mérida", types: ["locality"] },
              { long_name: "Yucatán", types: ["administrative_area_level_1"] },
              { long_name: "97000", types: ["postal_code"] },
            ],
          },
        ],
      }),
    ).toMatchObject({ street: "Calle 60", extNumber: "491", neighborhood: "Centro", city: "Mérida", state: "Yucatán", postalCode: "97000" });
    expect(parseNominatim({ display_name: "x", address: { road: "Calle 60", suburb: "Centro", city: "Mérida", state: "Yucatán", postcode: "97000" } })).toMatchObject({
      street: "Calle 60",
      neighborhood: "Centro",
      city: "Mérida",
      postalCode: "97000",
    });
    expect(parseGoogle({ results: [] })).toBeNull();
    expect(formatAddress({ street: "60", extNumber: "491", intNumber: null, neighborhood: "Centro", city: "Mérida", state: null, postalCode: null, references: null })).toBe("Calle 60 491, col. Centro, Mérida");
  });
});

describe("dirección de entrega", () => {
  it("sin direcciones ni ubicación, pide que mande su ubicación", async () => {
    const w = await store();
    const r = await call("direccion_de_envio", {}, await ctxOf(w));
    expect(r.direcciones_guardadas).toEqual([]);
    expect(r.instruccion).toMatch(/pedir_ubicacion/);
  });

  it("con la ubicación sugiere la dirección y pide confirmar el número y lo que falte", async () => {
    const w = await store();
    await shareLocation(w);
    const r = await call("direccion_de_envio", {}, await ctxOf(w));
    expect(r.ubicacion_recibida.direccion_sugerida).toMatchObject({ calle: "Calle 60", colonia: "Centro", codigo_postal: "97000" });
    expect(r.ubicacion_recibida.pedir_o_confirmar).toContain("numero_exterior");
    // Sin servicio de mapas: igual se avisa y se pide a mano.
    const plain = await call("direccion_de_envio", {}, await ctxOf(w, false));
    expect(plain.ubicacion_recibida.nota).toMatch(/calle, número y colonia/);
  });

  it("guarda solo después de que el cliente confirma, con las coordenadas de la ubicación", async () => {
    const w = await store();
    await shareLocation(w);
    const ctx = await ctxOf(w);
    const summary = await call("guardar_direccion", { ...casa, usar_ubicacion: true }, ctx);
    expect(summary.requiere_confirmacion).toBe(true);
    expect(JSON.stringify(summary)).toMatch(/Calle 60 491 int\. B, col\. Centro, Mérida, Yucatán, C\.P\. 97000\. Referencias: Portón verde/);
    // Confirmar en el mismo turno no vale.
    expect(await call("guardar_direccion", { ...casa, usar_ubicacion: true, confirmado: true }, ctx)).toMatchObject({ error: "falta_confirmacion" });
    expect(await saved(w)).toHaveLength(0);
    ctx.inboundCount += 1;
    expect(await call("guardar_direccion", { ...casa, usar_ubicacion: true, confirmado: true }, ctx)).toMatchObject({ ok: true });
    const [a] = await saved(w);
    expect(a).toMatchObject({ street: "Calle 60", intNumber: "B", isDefault: true, latitude: 20.9754, longitude: -89.6169 });

    // En la siguiente compra: ya no ofrece la ubicacion vieja, solo la direccion guardada.
    const next = await call("direccion_de_envio", {}, await ctxOf(w));
    expect(next.ubicacion_recibida).toBeUndefined();
    expect(next.direcciones_guardadas).toEqual([expect.objectContaining({ direccion_id: a!.id, predeterminada: true })]);
    expect(next.instruccion).toMatch(/elegir_direccion/);
  });

  it("la misma dirección no se duplica; una nueva queda como predeterminada y se puede volver a elegir la anterior", async () => {
    const w = await store();
    await saveConfirmed(w, casa);
    await saveConfirmed(w, { ...casa, referencias: "Portón negro" });
    expect(await saved(w)).toHaveLength(1);
    const { result } = await saveConfirmed(w, { ...casa, calle: "Calle 21", numero_exterior: "100", numero_interior: undefined, etiqueta: "Oficina" });
    const rows = await saved(w);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.isDefault)?.id).toBe(result.direccion_id);
    const home = rows.find((r) => r.street === "Calle 60")!;
    expect(await call("elegir_direccion", { direccion_id: home.id }, await ctxOf(w))).toMatchObject({ ok: true });
    expect((await saved(w)).filter((r) => r.isDefault).map((r) => r.id)).toEqual([home.id]);
  });

  it("si al confirmar el modelo agrega una referencia vacía o el estado, no vuelve a preguntar", async () => {
    const w = await store();
    const ctx = await ctxOf(w);
    const base = { calle: "Calle 60", numero_exterior: "491", colonia: "Centro", ciudad: "Mérida" };
    expect((await call("guardar_direccion", base, ctx)).requiere_confirmacion).toBe(true);
    ctx.inboundCount += 1;
    const r = await call("guardar_direccion", { ...base, referencias: "sin referencias", estado: "Yucatán", confirmado: true }, ctx);
    expect(r).toMatchObject({ ok: true });
    expect((await saved(w))[0]).toMatchObject({ references: null, state: "Yucatán" });
  });

  it("si el modelo repite el resumen tras el sí del cliente, le pide confirmar sin volver a preguntar", async () => {
    const w = await store();
    const ctx = await ctxOf(w);
    await call("guardar_direccion", casa, ctx);
    ctx.inboundCount += 1;
    const again = await call("guardar_direccion", casa, ctx);
    expect(again).toMatchObject({ ya_resumido: true });
    expect(again.requiere_confirmacion).toBeUndefined();
    expect(await call("guardar_direccion", { ...casa, confirmado: true }, ctx)).toMatchObject({ ok: true });
  });

  it("pedir_ubicacion agrega el boton una sola vez por respuesta", async () => {
    const w = await store();
    const ctx = await ctxOf(w);
    expect(await call("pedir_ubicacion", {}, ctx)).toMatchObject({ ok: true });
    await call("pedir_ubicacion", {}, ctx);
    expect(ctx.attachments).toEqual([{ type: "interactive", kind: "location_request", text: expect.stringMatching(/Enviar ubicación/) }]);
  });

  it("no deja usar direcciones de otro cliente", async () => {
    const a = await store();
    const b = await store();
    const { result } = await saveConfirmed(a, casa);
    expect(await call("elegir_direccion", { direccion_id: result.direccion_id }, await ctxOf(b))).toMatchObject({ error: "direccion_no_encontrada" });
    expect((await call("direccion_de_envio", {}, await ctxOf(b))).direcciones_guardadas).toEqual([]);
  });
});
