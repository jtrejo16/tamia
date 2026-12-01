import { describe, expect, it, vi } from "vitest";
import {
  LLMError,
  MODEL_TIERS,
  ManagedLLM,
  defaultModelSettings,
  estimateTurnCostUsd,
  parseCatalog,
  parseModelSettings,
  probeModel,
  tierOfModel,
  validateModelSettings,
  type ChatRequest,
} from "../src";

const okFor = (model: string) =>
  new Response(JSON.stringify({ model, choices: [{ message: { role: "assistant", content: "hola" }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 2, cost: 0 } }));
const err = (status: number, message = "boom") => new Response(JSON.stringify({ error: { code: status, message } }), { status });

const req = (over: Partial<ChatRequest> = {}): ChatRequest => ({ model: MODEL_TIERS.economico.model, fallbackModel: MODEL_TIERS.economico.fallback, messages: [{ role: "user", content: "Hola" }], ...over });
const sentModels = (f: ReturnType<typeof vi.fn>) => f.mock.calls.map((c) => JSON.parse(c[1].body).model as string);

describe("ajustes de modelos", () => {
  it("los de fabrica son validos y la cadena gratuita no esta vacia", () => {
    const d = defaultModelSettings();
    expect(validateModelSettings(d)).toMatchObject({ ok: true });
    expect(d.freeModels.length).toBeGreaterThanOrEqual(2);
    expect(d.plans.economico.model).toBe(MODEL_TIERS.economico.model);
  });

  it("al guardar rechaza lo que no sirve, con el motivo, y quita repetidos", () => {
    const d = defaultModelSettings();
    expect(validateModelSettings({ ...d, freeModels: [] })).toMatchObject({ ok: false });
    expect(validateModelSettings({ ...d, freeModels: ["sin-barra"] })).toMatchObject({ ok: false, error: expect.stringContaining("sin-barra") });
    expect(validateModelSettings({ ...d, freeModels: Array.from({ length: 9 }, (_, i) => `a/m${i}:free`) })).toMatchObject({ ok: false });
    expect(validateModelSettings({ ...d, mode: "otro" })).toMatchObject({ ok: false });
    expect(validateModelSettings({ ...d, plans: { ...d.plans, premium: { model: "x/y", fallback: "no valido" } } })).toMatchObject({ ok: false, error: expect.stringContaining("Premium") });
    const dup = validateModelSettings({ ...d, freeModels: ["a/b:free", "a/b:free", "c/d:free"] });
    expect(dup.ok && dup.settings.freeModels).toEqual(["a/b:free", "c/d:free"]);
  });

  it("al leer lo guardado, lo que falte o este mal se reemplaza por lo de fabrica (nunca rompe)", () => {
    expect(parseModelSettings(null)).toEqual(defaultModelSettings());
    expect(parseModelSettings("basura")).toEqual(defaultModelSettings());
    const p = parseModelSettings({ mode: "free", freeModels: ["a/b:free", 7, "mal"], plans: { premium: { model: "x/y", fallback: "x/z" }, economico: { model: "roto" } } });
    expect(p.mode).toBe("free");
    expect(p.freeModels).toEqual(["a/b:free"]);
    expect(p.plans.premium).toEqual({ model: "x/y", fallback: "x/z" });
    expect(p.plans.economico).toEqual(defaultModelSettings().plans.economico);
  });
});

describe("ManagedLLM en modo gratuito: cadena de respaldo", () => {
  const settings = { mode: "free", freeModels: ["a/uno:free", "b/dos:free", "c/tres:free"], plans: defaultModelSettings().plans };
  const make = (fetchMock: typeof fetch, extra = {}) => new ManagedLLM({ apiKey: "k", loadSettings: async () => settings, fetch: fetchMock, ...extra });

  it("si el primero falla (429) y el segundo se cuelga o da error, se queda con el tercero que si contesta", async () => {
    const f = vi.fn().mockResolvedValueOnce(err(429, "rate-limited upstream")).mockResolvedValueOnce(err(500)).mockImplementationOnce(async (_u, init) => okFor(JSON.parse(init.body).model));
    const res = await make(f).chat(req());
    expect(sentModels(f)).toEqual(["a/uno:free", "b/dos:free", "c/tres:free"]);
    expect(res).toMatchObject({ model: "c/tres:free", usedFallback: true });
  });

  it("si el primero contesta no se prueba ningun otro, y se ignora el modelo que pida el negocio", async () => {
    const f = vi.fn().mockImplementation(async (_u, init) => okFor(JSON.parse(init.body).model));
    const res = await make(f).chat(req({ model: "anthropic/claude-opus-5.5", dataCollection: "deny" }));
    expect(sentModels(f)).toEqual(["a/uno:free"]);
    expect(res.usedFallback).toBe(false);
    // «deny» dejaria sin proveedores a los gratuitos: se pide «allow».
    expect(JSON.stringify(JSON.parse(f.mock.calls[0]![1].body).provider ?? {})).not.toContain("deny");
  });

  it("si todos fallan lanza el ultimo error (para que el turno escale con su aviso)", async () => {
    const f = vi.fn().mockResolvedValue(err(429));
    await expect(make(f).chat(req())).rejects.toBeInstanceOf(LLMError);
    expect(f).toHaveBeenCalledTimes(3);
  });
});

describe("ManagedLLM en modo de pago: el nivel del negocio se traduce al modelo del plan", () => {
  const custom = defaultModelSettings();
  custom.plans.economico = { model: "openai/gpt-5.6-luna", fallback: "anthropic/claude-haiku-5.5" };
  const make = (fetchMock: typeof fetch, settings: unknown = { ...custom, mode: "paid" }, extra = {}) => new ManagedLLM({ apiKey: "k", loadSettings: async () => settings, fetch: fetchMock, ...extra });

  it("un negocio con el modelo economico de fabrica usa el que el operador puso para Esencial", async () => {
    const f = vi.fn().mockImplementation(async (_u, init) => okFor(JSON.parse(init.body).model));
    await make(f).chat(req());
    expect(sentModels(f)).toEqual(["openai/gpt-5.6-luna"]);
  });

  it("tambien reconoce el modelo que el operador puso antes, y deja tal cual un modelo que no es de ningun nivel", async () => {
    expect(tierOfModel("openai/gpt-5.6-luna", custom)).toBe("economico");
    expect(tierOfModel(MODEL_TIERS.premium.model, custom)).toBe("premium");
    expect(tierOfModel("otro/modelo", custom)).toBeNull();
    const f = vi.fn().mockImplementation(async (_u, init) => okFor(JSON.parse(init.body).model));
    await make(f).chat(req({ model: "otro/modelo", fallbackModel: undefined }));
    expect(sentModels(f)).toEqual(["otro/modelo"]);
  });

  it("si el principal falla, usa el respaldo del plan", async () => {
    const f = vi.fn().mockResolvedValueOnce(err(503)).mockImplementationOnce(async (_u, init) => okFor(JSON.parse(init.body).model));
    const res = await make(f).chat(req());
    expect(sentModels(f)).toEqual(["openai/gpt-5.6-luna", "anthropic/claude-haiku-5.5"]);
    expect(res.usedFallback).toBe(true);
  });
});

describe("ManagedLLM: modo y memoria de ajustes", () => {
  it("el modo: forzado > ajustes del operador > variable LLM_MODE > de pago", async () => {
    const load = (mode: unknown) => async () => ({ ...defaultModelSettings(), mode });
    const m = (o: { env?: string; mode?: unknown; force?: "free" | "paid" }) => new ManagedLLM({ apiKey: "k", envMode: o.env, forceMode: o.force, loadSettings: load(o.mode ?? null) }).mode();
    expect(await m({})).toBe("paid");
    expect(await m({ env: "free" })).toBe("free");
    expect(await m({ env: "free", mode: "paid" })).toBe("paid");
    expect(await m({ env: "paid", mode: "free" })).toBe("free");
    expect(await m({ env: "paid", mode: "paid", force: "free" })).toBe("free");
  });

  it("recuerda los ajustes unos segundos y luego los vuelve a leer", async () => {
    let t = 0;
    const load = vi.fn().mockResolvedValue(defaultModelSettings());
    const m = new ManagedLLM({ apiKey: "k", loadSettings: load, now: () => t, settingsTtlMs: 30_000 });
    await m.settings();
    await m.settings();
    t = 29_000;
    await m.settings();
    expect(load).toHaveBeenCalledTimes(1);
    t = 31_000;
    await m.settings();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("si no se pueden leer los ajustes no se cae: usa lo ultimo que supo o lo de fabrica", async () => {
    let t = 0;
    const load = vi.fn().mockResolvedValueOnce({ ...defaultModelSettings(), freeModels: ["a/b:free"] }).mockRejectedValue(new Error("base caida"));
    const m = new ManagedLLM({ apiKey: "k", loadSettings: load, now: () => t, settingsTtlMs: 30_000 });
    expect((await m.settings()).freeModels).toEqual(["a/b:free"]);
    t = 60_000;
    expect((await m.settings()).freeModels).toEqual(["a/b:free"]);
    const fresh = new ManagedLLM({ apiKey: "k", loadSettings: async () => Promise.reject(new Error("x")) });
    expect(await fresh.settings()).toEqual(defaultModelSettings());
  });
});

describe("catalogo y prueba de modelos", () => {
  const sample = {
    data: [
      { id: "anthropic/claude-haiku-5.5", name: "Claude Haiku 5.5", context_length: 200000, pricing: { prompt: "0.0000001", completion: "0.0000005" }, supported_parameters: ["tools", "temperature"], architecture: { output_modalities: ["text"] } },
      { id: "nvidia/nemotron-3.5-lightning:free", name: "Nemotron Lightning", pricing: { prompt: "0", completion: "0" }, supported_parameters: ["tools"] },
      { id: "x/solo-imagen", pricing: { prompt: "0.1", completion: "0.1" }, architecture: { output_modalities: ["image"] } },
      { name: "sin id" },
    ],
  };

  it("lee precios por millon de tokens, gratuitos y soporte de herramientas, y salta lo que no es texto", () => {
    const c = parseCatalog(sample);
    expect(c.map((m) => m.id)).toEqual(["anthropic/claude-haiku-5.5", "nvidia/nemotron-3.5-lightning:free"]);
    expect(c[0]).toMatchObject({ promptPerM: 0.1, completionPerM: 0.5, free: false, tools: true, contextLength: 200000 });
    expect(c[1]).toMatchObject({ free: true, tools: true, promptPerM: 0 });
    expect(parseCatalog(null)).toEqual([]);
  });

  it("estima el costo de un mensaje de cliente (16 mil tokens de entrada, ~500 de salida)", () => {
    expect(estimateTurnCostUsd({ promptPerM: 0.1, completionPerM: 0.5 })).toBeCloseTo(0.0019, 4);
    expect(estimateTurnCostUsd({ promptPerM: 2, completionPerM: 10 })).toBeCloseTo(0.03725, 4);
    expect(estimateTurnCostUsd({ promptPerM: 0, completionPerM: 0 })).toBe(0);
  });

  it("la prueba dice si contesta, si llamo la herramienta y cuanto tardo; y explica el fallo", async () => {
    const withTool = vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: null, tool_calls: [{ id: "1" }] } }] })));
    expect(await probeModel({ apiKey: "k", model: "a/b", fetch: withTool })).toMatchObject({ ok: true, toolCall: true });
    const textOnly = vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: "El precio es..." } }] })));
    expect(await probeModel({ apiKey: "k", model: "a/b", fetch: textOnly })).toMatchObject({ ok: true, toolCall: false });
    const limited = vi.fn().mockResolvedValue(err(429));
    expect(await probeModel({ apiKey: "k", model: "a/b", fetch: limited })).toMatchObject({ ok: false, error: "limite del proveedor (429)" });
    const hung = vi.fn().mockRejectedValue(Object.assign(new Error("t"), { name: "TimeoutError" }));
    expect(await probeModel({ apiKey: "k", model: "a/b", fetch: hung })).toMatchObject({ ok: false, error: "no contesto a tiempo" });
    expect(JSON.parse(withTool.mock.calls[0]![1].body).tools[0].function.name).toBe("consultar_precios");
    expect(withTool.mock.calls[0]![1].headers.Authorization).toBe("Bearer k");
  });
});
