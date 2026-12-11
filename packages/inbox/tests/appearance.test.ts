import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LOGO_MAX_CHARS, getAppearance, setLogo } from "../src";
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

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

describe("logo del negocio", () => {
  it("el dueño lo sube, lo ve todo el equipo y lo puede quitar", async () => {
    const w = await makeWorld(dbs.owner);
    worlds.push(w);
    expect(await getAppearance(dbs.app.db, w.owner)).toEqual({ logo: null });
    expect(await setLogo(dbs.app.db, w.owner, PNG)).toEqual({ ok: true });
    expect(await getAppearance(dbs.app.db, w.agent)).toEqual({ logo: PNG });
    expect(await setLogo(dbs.app.db, w.owner, null)).toEqual({ ok: true });
    expect((await getAppearance(dbs.app.db, w.owner)).logo).toBeNull();
  });

  it("solo el dueño lo cambia, y solo acepta imagenes pequeñas png, jpeg o webp", async () => {
    const w = await makeWorld(dbs.owner);
    worlds.push(w);
    expect(await setLogo(dbs.app.db, w.agent, PNG)).toEqual({ ok: false, error: "forbidden" });
    expect(await setLogo(dbs.app.db, w.owner, "data:image/svg+xml;base64,PHN2Zz4=")).toEqual({ ok: false, error: "invalid_logo" });
    expect(await setLogo(dbs.app.db, w.owner, "https://ejemplo.com/logo.png")).toEqual({ ok: false, error: "invalid_logo" });
    expect(await setLogo(dbs.app.db, w.owner, `data:image/png;base64,${"A".repeat(LOGO_MAX_CHARS)}`)).toEqual({ ok: false, error: "logo_too_large" });
    expect((await getAppearance(dbs.app.db, w.owner)).logo).toBeNull();
  });

  it("no mezcla negocios", async () => {
    const a = await makeWorld(dbs.owner);
    const b = await makeWorld(dbs.owner);
    worlds.push(a, b);
    await setLogo(dbs.app.db, a.owner, PNG);
    expect((await getAppearance(dbs.app.db, b.owner)).logo).toBeNull();
  });
});
