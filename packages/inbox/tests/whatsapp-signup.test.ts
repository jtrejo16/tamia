import { randomBytes } from "node:crypto";
import { auditLog, channels } from "@empleado/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectEmbeddedSignup, loadChannelAccess } from "../src";
import { dropWorld, makeWorld, openDbs, type Dbs, type World } from "./helpers";

let dbs: Dbs;
const worlds: World[] = [];
const KEY = randomBytes(32);
beforeAll(() => {
  dbs = openDbs();
});
afterAll(async () => {
  for (const w of worlds) await dropWorld(dbs.owner, w);
  await dbs.app.close();
  await dbs.owner.close();
});

const world = async () => {
  const w = await makeWorld(dbs.owner);
  worlds.push(w);
  return w;
};
const unique = () => String(Math.floor(1e12 + Math.random() * 9e12));
const BUSINESS_TOKEN = "EAAB" + "y".repeat(60);

/** Meta falso: canjea el codigo, y valida la clave del negocio en el resto de las llamadas. */
function fakeMeta(opts: { codeStatus?: number; codeBody?: unknown; onBizApp?: boolean; syncFails?: boolean } = {}) {
  const calls: Array<{ method: string; path: string; search: string; auth: string | null; body: string | null }> = [];
  const fetchFake = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(String(url));
    const auth = new Headers(init?.headers).get("authorization");
    calls.push({ method: init?.method ?? "GET", path: u.pathname, search: u.search, auth, body: typeof init?.body === "string" ? init.body : null });
    const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
    if (u.pathname.endsWith("/oauth/access_token")) return json(opts.codeBody ?? { access_token: BUSINESS_TOKEN }, opts.codeStatus ?? 200);
    if (auth !== `Bearer ${BUSINESS_TOKEN}`) return json({ error: { code: 190, message: "Invalid OAuth access token" } }, 401);
    if (u.pathname.endsWith("/subscribed_apps")) return json({ success: true });
    if (u.pathname.endsWith("/smb_app_data")) return opts.syncFails ? json({ error: { message: "ya se pidio" } }, 400) : json({ messaging_product: "whatsapp", request_id: "REQ-" + calls.length });
    if (u.search.includes("is_on_biz_app")) return json({ is_on_biz_app: opts.onBizApp ?? true, platform_type: "CLOUD_API" });
    return json({ display_phone_number: "+52 998 765 4321", verified_name: "Taquería Norte", quality_rating: "GREEN" });
  }) as typeof fetch;
  return { deps: { key: KEY, appId: "APP1", appSecret: "SECRETO-DE-LA-APP", fetch: fetchFake }, calls };
}

const data = (over: Record<string, unknown> = {}) => ({ code: "AQD-codigo-de-un-solo-uso", phoneNumberId: unique(), wabaId: unique(), coexistence: true, ...over });

describe("conectar WhatsApp con el registro integrado de Meta (QR / coexistencia)", () => {
  it("canjea el codigo, conecta el numero, guarda la clave cifrada y anota la coexistencia", async () => {
    const w = await world();
    const { deps, calls } = fakeMeta();
    const input = data();
    const res = await connectEmbeddedSignup(dbs.app.db, deps, w.owner, input);
    expect(res).toEqual({ ok: true, displayPhone: "+52 998 765 4321", verifiedName: "Taquería Norte", coexistence: true, warnings: [] });

    // El canje lleva el secreto de la app SOLO en el cuerpo hacia Meta y sin redirect_uri (codigo del SDK).
    const exchange = calls[0]!;
    expect(exchange.path).toMatch(/\/oauth\/access_token$/);
    const params = new URLSearchParams(exchange.body!);
    expect(params.get("client_id")).toBe("APP1");
    expect(params.get("client_secret")).toBe("SECRETO-DE-LA-APP");
    expect(params.get("code")).toBe(input.code);
    expect(params.has("redirect_uri")).toBe(false);
    // Despues se comprueba el numero, se suscribe la cuenta y, por ser coexistencia, se pide UNA vez cada sincronizacion de la app del celular.
    expect(calls.slice(1).map((c) => `${c.method} ${c.path.split("/").slice(2).join("/")}`)).toEqual([
      `GET ${input.phoneNumberId}`,
      `POST ${input.wabaId}/subscribed_apps`,
      `GET ${input.phoneNumberId}`,
      `POST ${input.phoneNumberId}/smb_app_data`,
      `POST ${input.phoneNumberId}/smb_app_data`,
    ]);
    expect(calls.filter((c) => c.path.endsWith("/smb_app_data")).map((c) => JSON.parse(c.body!))).toEqual([
      { messaging_product: "whatsapp", sync_type: "smb_app_state_sync" },
      { messaging_product: "whatsapp", sync_type: "history" },
    ]);

    const [row] = await dbs.owner.db.select().from(channels).where(eq(channels.tenantId, w.tenantId));
    expect(row).toMatchObject({ externalId: input.phoneNumberId, wabaId: input.wabaId, status: "active" });
    expect(row!.meta).toMatchObject({ signup: "embedded", coexistence: true, sync: { contacts: expect.stringContaining("REQ-"), history: expect.stringContaining("REQ-") } });
    expect(row!.credentialsEnc!.toString("utf8")).not.toContain(BUSINESS_TOKEN);
    expect((await loadChannelAccess(dbs.app.db, KEY, w.tenantId, row!.id))?.accessToken).toBe(BUSINESS_TOKEN);

    // La bitacora no guarda ni la clave ni el codigo.
    const audit = (await dbs.owner.db.select().from(auditLog).where(eq(auditLog.tenantId, w.tenantId))).find((a) => a.action === "channel.embedded_signup");
    expect(audit).toBeTruthy();
    expect(JSON.stringify(audit)).not.toContain(BUSINESS_TOKEN);
    expect(JSON.stringify(audit)).not.toContain(input.code);
  });

  it("un numero que NO esta en la app WhatsApp Business conecta sin pedir sincronizacion, aunque la ventana diga lo contrario", async () => {
    const w = await world();
    const { deps, calls } = fakeMeta({ onBizApp: false });
    const res = await connectEmbeddedSignup(dbs.app.db, deps, w.owner, data({ coexistence: true }));
    expect(res).toMatchObject({ ok: true, coexistence: false, warnings: [] });
    expect(calls.some((c) => c.path.endsWith("/smb_app_data"))).toBe(false);
    const [row] = await dbs.owner.db.select().from(channels).where(eq(channels.tenantId, w.tenantId));
    expect(row!.meta).toMatchObject({ coexistence: false });
  });

  it("si Meta rechaza la sincronizacion, el numero queda conectado y se avisa que hay que reconectar", async () => {
    const w = await world();
    const { deps } = fakeMeta({ syncFails: true });
    const res = await connectEmbeddedSignup(dbs.app.db, deps, w.owner, data());
    expect(res).toMatchObject({ ok: true, coexistence: true });
    expect((res as { warnings: string[] }).warnings).toHaveLength(1);
    const [row] = await dbs.owner.db.select().from(channels).where(eq(channels.tenantId, w.tenantId));
    expect(row!.status).toBe("active");
  });

  it("si Meta rechaza el codigo no se guarda nada", async () => {
    const w = await world();
    const [before] = await dbs.owner.db.select().from(channels).where(eq(channels.tenantId, w.tenantId));
    const { deps, calls } = fakeMeta({ codeStatus: 400, codeBody: { error: { message: "code expired" } } });
    expect(await connectEmbeddedSignup(dbs.app.db, deps, w.owner, data())).toEqual({ ok: false, error: "meta_rejected" });
    expect(calls).toHaveLength(1); // ni siquiera pregunta por el numero
    const [after] = await dbs.owner.db.select().from(channels).where(eq(channels.tenantId, w.tenantId));
    expect(after!.externalId).toBe(before!.externalId);
  });

  it("si Meta no responde se avisa como no disponible", async () => {
    const w = await world();
    const { deps } = fakeMeta({ codeStatus: 503, codeBody: {} });
    expect(await connectEmbeddedSignup(dbs.app.db, deps, w.owner, data())).toEqual({ ok: false, error: "meta_unavailable" });
  });

  it("rechaza datos incompletos o mal formados antes de llamar a Meta", async () => {
    const w = await world();
    const { deps, calls } = fakeMeta();
    for (const bad of [{}, data({ code: "" }), data({ phoneNumberId: "abc" }), data({ wabaId: "" }), data({ code: "tiene espacios dentro" })]) {
      expect(await connectEmbeddedSignup(dbs.app.db, deps, w.owner, bad)).toMatchObject({ ok: false, error: "invalid" });
    }
    expect(calls).toHaveLength(0);
  });

  it("solo el dueño puede conectar", async () => {
    const w = await world();
    const { deps, calls } = fakeMeta();
    expect(await connectEmbeddedSignup(dbs.app.db, deps, w.agent, data())).toEqual({ ok: false, error: "forbidden" });
    expect(calls).toHaveLength(0);
  });
});
