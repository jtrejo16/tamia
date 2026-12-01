import "server-only";
import { parseCatalog, type CatalogModel } from "@empleado/llm";

/**
 * Catalogo de modelos de OpenRouter con precio, para que el operador elija. Se consulta con la clave del servidor y se recuerda
 * 10 minutos (la lista pesa unos cientos de KB y cambia poco). Si OpenRouter no contesta devuelve lo ultimo que se supo o [].
 */
const TTL_MS = 10 * 60_000;
let cache: { at: number; models: CatalogModel[] } | null = null;

export async function getModelCatalog(apiKey: string): Promise<{ models: CatalogModel[]; fresh: boolean }> {
  if (cache && Date.now() - cache.at < TTL_MS) return { models: cache.models, fresh: true };
  try {
    const res = await fetch("https://openrouter.ai/api/v1/models", { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const models = parseCatalog(await res.json());
    if (models.length === 0) throw new Error("catalogo vacio");
    cache = { at: Date.now(), models };
    return { models, fresh: true };
  } catch (error) {
    console.error("[modelos] no se pudo leer el catalogo de OpenRouter:", error instanceof Error ? error.message : error);
    return { models: cache?.models ?? [], fresh: false };
  }
}

/** Credito de la cuenta de OpenRouter (total comprado y usado, en dolares), o null si no se pudo consultar. */
export async function getOpenRouterCredits(apiKey: string): Promise<{ total: number; used: number; remaining: number } | null> {
  try {
    const res = await fetch("https://openrouter.ai/api/v1/credits", { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    const d = ((await res.json()) as { data?: { total_credits?: number; total_usage?: number } }).data;
    if (typeof d?.total_credits !== "number" || typeof d.total_usage !== "number") return null;
    return { total: d.total_credits, used: d.total_usage, remaining: Math.max(0, d.total_credits - d.total_usage) };
  } catch {
    return null;
  }
}
