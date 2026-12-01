import { isOperator } from "@empleado/db";
import { getModelSettings, operatorSaveModelSettings } from "@empleado/inbox";
import { TIER_IDS, defaultModelSettings, type ModelSettings } from "@empleado/llm";
import { NextResponse } from "next/server";
import { authed, failure, readJson, respond } from "@/lib/api";
import { getModelCatalog, getOpenRouterCredits } from "@/lib/model-catalog";
import { effectiveLlmMode, getDb, getDemoLLM, getManagedLLM, llmMode } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Modelos de IA que elige el operador: ver (con catalogo y precios) y guardar. Solo operador (lo valida la base de datos). */
export const GET = authed(async (_req, ctx) => {
  const db = getDb();
  if (!(await isOperator(db, ctx.userId))) return failure("forbidden");
  const apiKey = process.env.OPENROUTER_API_KEY?.trim() ?? "";
  const [settings, catalog, credits, mode] = await Promise.all([
    getModelSettings(db),
    apiKey ? getModelCatalog(apiKey) : Promise.resolve({ models: [], fresh: false }),
    apiKey ? getOpenRouterCredits(apiKey) : Promise.resolve(null),
    effectiveLlmMode(),
  ]);
  return NextResponse.json({
    ok: true,
    settings,
    defaults: defaultModelSettings(),
    envMode: llmMode(),
    effectiveMode: mode,
    hasKey: Boolean(apiKey),
    credits,
    catalog: catalog.models,
    catalogFresh: catalog.fresh,
  });
});

export const POST = authed(async (req, ctx) => {
  const db = getDb();
  if (!(await isOperator(db, ctx.userId))) return failure("forbidden");
  const body = await readJson(req);

  // Si se pudo leer el catalogo, cada modelo elegido debe existir ahi y llamar herramientas (el asistente las necesita).
  const apiKey = process.env.OPENROUTER_API_KEY?.trim() ?? "";
  if (apiKey) {
    const { models } = await getModelCatalog(apiKey);
    if (models.length > 0) {
      const byId = new Map(models.map((m) => [m.id, m]));
      const chosen = new Set<string>();
      const settings = body as Partial<ModelSettings>;
      for (const id of Array.isArray(settings.freeModels) ? settings.freeModels : []) if (typeof id === "string") chosen.add(id);
      for (const tier of TIER_IDS) {
        const p = settings.plans?.[tier];
        if (p) for (const id of [p.model, p.fallback]) if (typeof id === "string") chosen.add(id);
      }
      for (const id of chosen) {
        const m = byId.get(id);
        if (!m) return NextResponse.json({ ok: false, error: "invalid", message: `«${id}» no existe en OpenRouter (o ya no esta disponible).` }, { status: 400 });
        if (!m.tools) return NextResponse.json({ ok: false, error: "invalid", message: `«${id}» no llama herramientas, y el asistente las necesita para consultar precios y agendar.` }, { status: 400 });
      }
    }
  }

  const result = await operatorSaveModelSettings(db, ctx.userId, body);
  if (result.ok) {
    // Este servicio usa los ajustes nuevos de inmediato; el worker los toma en menos de 30 segundos.
    getManagedLLM().refresh();
    getDemoLLM().refresh();
  }
  return respond(result);
});
