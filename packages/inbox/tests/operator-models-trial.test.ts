import { auditLog, platformSettings, subscriptions, tenants, users } from "@empleado/db";
import { defaultModelSettings } from "@empleado/llm";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MODEL_SETTINGS_KEY, getModelSettings, loadModelSettingsRaw, operatorSaveModelSettings, operatorSetTrialUntil } from "../src";
import { dropWorld, makeWorld, openDbs, type Dbs, type World } from "./helpers";

let dbs: Dbs;
const worlds: World[] = [];
let before: unknown = null;
beforeAll(async () => {
  dbs = openDbs();
  // Los ajustes son de toda la plataforma: se guarda lo que habia y se restaura al terminar.
  const [row] = await dbs.owner.db.select().from(platformSettings).where(eq(platformSettings.key, MODEL_SETTINGS_KEY));
  before = row?.value ?? null;
});
afterAll(async () => {
  if (before === null) await dbs.owner.db.delete(platformSettings).where(eq(platformSettings.key, MODEL_SETTINGS_KEY));
  else await dbs.owner.db.update(platformSettings).set({ value: before as never }).where(eq(platformSettings.key, MODEL_SETTINGS_KEY));
  for (const w of worlds) await dropWorld(dbs.owner, w);
  await dbs.app.close();
  await dbs.owner.close();
});

async function operatorWorld() {
  const w = await makeWorld(dbs.owner);
  worlds.push(w);
  await dbs.owner.db.update(users).set({ isOperator: true }).where(eq(users.id, w.ownerId));
  return w;
}

const dayStr = (offsetDays: number, from = Date.now()) => new Date(from + offsetDays * 86_400_000).toISOString().slice(0, 10);

describe("modelos de IA que elige el operador", () => {
  it("sin nada guardado se usan los de fabrica", async () => {
    await dbs.owner.db.delete(platformSettings).where(eq(platformSettings.key, MODEL_SETTINGS_KEY));
    expect(await loadModelSettingsRaw(dbs.app.db)).toBeNull();
    expect(await getModelSettings(dbs.app.db)).toEqual(defaultModelSettings());
  });

  it("solo el operador guarda; el dueno de un negocio no (ni por la funcion ni directo a la tabla)", async () => {
    const op = await operatorWorld();
    const client = await makeWorld(dbs.owner);
    worlds.push(client);
    const next = { ...defaultModelSettings(), mode: "paid" as const, freeModels: ["a/uno:free", "b/dos:free"] };

    expect(await operatorSaveModelSettings(dbs.app.db, client.ownerId, next)).toMatchObject({ ok: false, error: "forbidden" });
    expect(await loadModelSettingsRaw(dbs.app.db)).toBeNull();

    // El rol de la aplicacion no puede escribir la tabla: ni siquiera con un SQL directo.
    await expect(dbs.app.db.insert(platformSettings).values({ key: "models", value: next as never })).rejects.toThrow();
    // La funcion de la base tambien exige ser operador.
    await expect(dbs.app.db.execute(`select operator_set_setting('models', '{}'::jsonb)` as never)).rejects.toThrow();

    const saved = await operatorSaveModelSettings(dbs.app.db, op.ownerId, next);
    expect(saved).toMatchObject({ ok: true });
    expect(await getModelSettings(dbs.app.db)).toMatchObject({ mode: "paid", freeModels: ["a/uno:free", "b/dos:free"] });
    // Lo puede leer cualquiera de los servicios (el panel y el worker usan el rol de la aplicacion).
    expect(await loadModelSettingsRaw(dbs.app.db)).toMatchObject({ mode: "paid" });
  });

  it("rechaza ajustes invalidos con el motivo y no guarda nada a medias", async () => {
    const op = await operatorWorld();
    await dbs.owner.db.delete(platformSettings).where(eq(platformSettings.key, MODEL_SETTINGS_KEY));
    const bad = { ...defaultModelSettings(), freeModels: ["esto no es un modelo"] };
    const r = await operatorSaveModelSettings(dbs.app.db, op.ownerId, bad);
    expect(r).toMatchObject({ ok: false, error: "invalid", message: expect.stringContaining("no es un identificador") });
    expect(await loadModelSettingsRaw(dbs.app.db)).toBeNull();
  });
});

describe("ampliar la prueba gratis hasta una fecha", () => {
  async function trialClient(trialEndsAt: Date, status: "trialing" | "active" = "trialing") {
    const client = await makeWorld(dbs.owner);
    worlds.push(client);
    await dbs.owner.db.insert(subscriptions).values({ tenantId: client.tenantId, status, trialEndsAt });
    return client;
  }
  const endOf = async (tenantId: string) => (await dbs.owner.db.select().from(subscriptions).where(eq(subscriptions.tenantId, tenantId)))[0]!.trialEndsAt!;

  it("solo el operador; fija el fin de ESE dia en la zona del negocio y deja constancia", async () => {
    const op = await operatorWorld();
    const client = await trialClient(new Date(Date.now() + 2 * 86_400_000));
    await dbs.owner.db.update(tenants).set({ timezone: "America/Merida" }).where(eq(tenants.id, client.tenantId));
    const target = dayStr(20);

    expect(await operatorSetTrialUntil(dbs.app.db, client.ownerId, client.tenantId, target)).toMatchObject({ ok: false, error: "forbidden" });
    expect(await operatorSetTrialUntil(dbs.app.db, op.ownerId, client.tenantId, target)).toEqual({ ok: true });

    // Merida es UTC-6 todo el ano: el fin del dia 23:59:59 local son las 05:59:59 UTC del dia siguiente.
    const end = await endOf(client.tenantId);
    const next = new Date(`${target}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    expect(end.toISOString()).toBe(`${next.toISOString().slice(0, 10)}T05:59:59.000Z`);

    const log = await dbs.owner.db.select().from(auditLog).where(and(eq(auditLog.tenantId, client.tenantId), eq(auditLog.action, "operator.trial_until")));
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ userId: op.ownerId, diff: { until: target } });
  });

  it("reabre una prueba ya vencida (la suscripcion sigue «en prueba») y vuelve a dar acceso", async () => {
    const op = await operatorWorld();
    const client = await trialClient(new Date(Date.now() - 5 * 86_400_000));
    expect(await operatorSetTrialUntil(dbs.app.db, op.ownerId, client.tenantId, dayStr(10))).toEqual({ ok: true });
    expect((await endOf(client.tenantId)).getTime()).toBeGreaterThan(Date.now() + 9 * 86_400_000);
  });

  it("puede ACORTAR la fecha tambien (no solo ampliar), y hoy mismo cuenta si aun no termina el dia", async () => {
    const op = await operatorWorld();
    const client = await trialClient(new Date(Date.now() + 30 * 86_400_000));
    expect(await operatorSetTrialUntil(dbs.app.db, op.ownerId, client.tenantId, dayStr(3))).toEqual({ ok: true });
    expect((await endOf(client.tenantId)).getTime()).toBeLessThan(Date.now() + 5 * 86_400_000);
  });

  it("rechaza fechas mal escritas, pasadas o a mas de un ano; y no toca a quien ya paga", async () => {
    const op = await operatorWorld();
    const client = await trialClient(new Date(Date.now() + 2 * 86_400_000));
    for (const bad of ["", "mañana", "2027-13-40", "2027-02-30", dayStr(-5), dayStr(400), 20270101, null]) {
      expect(await operatorSetTrialUntil(dbs.app.db, op.ownerId, client.tenantId, bad)).toMatchObject({ ok: false, error: "invalid" });
    }
    const paying = await trialClient(new Date(Date.now() + 2 * 86_400_000), "active");
    expect(await operatorSetTrialUntil(dbs.app.db, op.ownerId, paying.tenantId, dayStr(10))).toMatchObject({ ok: false, error: "not_found" });
  });
});
