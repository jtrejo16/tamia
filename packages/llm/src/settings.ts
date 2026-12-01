import { FREE_MODELS, MODEL_TIERS, type LlmMode, type ModelTier } from "./models";

/**
 * Ajustes de IA que decide el OPERADOR de la plataforma desde su panel (se guardan en la base; ver `platform_settings`):
 *  - el modo (gratuito o de pago), que si no se fija manda la variable LLM_MODE;
 *  - la CADENA de modelos gratuitos, en orden: si uno falla, el sistema prueba el siguiente;
 *  - los modelos de cada plan de pago (principal y de respaldo): Esencial = economico, Profesional = balanceado, Premium = premium.
 */

export const TIER_IDS: readonly ModelTier[] = ["economico", "balanceado", "premium"];

/** Plan de venta que corresponde a cada nivel de IA (el nombre de los planes vive en @empleado/shared). */
export const TIER_PLAN: Record<ModelTier, string> = { economico: "Esencial", balanceado: "Profesional", premium: "Premium" };

/** Forma de un id de OpenRouter: «proveedor/modelo» con letras, numeros, punto, guion y «:free». */
export const MODEL_ID = /^[a-z0-9][a-z0-9._-]*\/[A-Za-z0-9._:-]+$/;
export const isModelId = (v: unknown): v is string => typeof v === "string" && v.length <= 120 && MODEL_ID.test(v);

export const MAX_FREE_MODELS = 8;

export interface TierModels {
  model: string;
  fallback: string;
}

export interface ModelSettings {
  /** null = lo que diga LLM_MODE en el servidor. */
  mode: LlmMode | null;
  /** Modelos gratuitos en orden de preferencia. */
  freeModels: string[];
  plans: Record<ModelTier, TierModels>;
}

/** Cadena gratuita de fabrica: los que contestan rapido y llaman herramientas (verificado 2026-12-01), y Gemma si Google se recupera. */
export const DEFAULT_FREE_CHAIN: readonly string[] = [FREE_MODELS.primary, FREE_MODELS.fallback, "google/gemma-4-31b-it:free"];

export function defaultModelSettings(): ModelSettings {
  return {
    mode: null,
    freeModels: [...DEFAULT_FREE_CHAIN],
    plans: {
      economico: { model: MODEL_TIERS.economico.model, fallback: MODEL_TIERS.economico.fallback },
      balanceado: { model: MODEL_TIERS.balanceado.model, fallback: MODEL_TIERS.balanceado.fallback },
      premium: { model: MODEL_TIERS.premium.model, fallback: MODEL_TIERS.premium.fallback },
    },
  };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Valida ajustes que vienen del panel. Devuelve el motivo en espanol si algo no sirve (no guarda a medias). */
export function validateModelSettings(raw: unknown): { ok: true; settings: ModelSettings } | { ok: false; error: string } {
  if (!isObj(raw)) return { ok: false, error: "Los ajustes no tienen el formato esperado." };
  const mode = raw.mode === "free" || raw.mode === "paid" ? raw.mode : raw.mode === null || raw.mode === undefined ? null : undefined;
  if (mode === undefined) return { ok: false, error: "El modo debe ser gratuito, de pago o el del servidor." };

  if (!Array.isArray(raw.freeModels) || raw.freeModels.length < 1 || raw.freeModels.length > MAX_FREE_MODELS) {
    return { ok: false, error: `La lista de modelos gratuitos debe tener de 1 a ${MAX_FREE_MODELS} modelos.` };
  }
  const freeModels: string[] = [];
  for (const m of raw.freeModels) {
    if (!isModelId(m)) return { ok: false, error: `«${String(m).slice(0, 60)}» no es un identificador de modelo valido (proveedor/modelo).` };
    if (!freeModels.includes(m)) freeModels.push(m);
  }

  const plans = {} as Record<ModelTier, TierModels>;
  const rawPlans = isObj(raw.plans) ? raw.plans : {};
  for (const tier of TIER_IDS) {
    const p = rawPlans[tier];
    if (!isObj(p) || !isModelId(p.model) || !isModelId(p.fallback)) {
      return { ok: false, error: `Falta un modelo valido (principal y de respaldo) para el plan ${TIER_PLAN[tier]}.` };
    }
    plans[tier] = { model: p.model, fallback: p.fallback };
  }
  return { ok: true, settings: { mode, freeModels, plans } };
}

/** Lee ajustes guardados con tolerancia: lo que falte o este mal se reemplaza por el valor de fabrica (nunca rompe el servicio). */
export function parseModelSettings(raw: unknown): ModelSettings {
  const base = defaultModelSettings();
  if (!isObj(raw)) return base;
  const mode = raw.mode === "free" || raw.mode === "paid" ? raw.mode : null;
  const free = Array.isArray(raw.freeModels) ? [...new Set(raw.freeModels.filter(isModelId))].slice(0, MAX_FREE_MODELS) : [];
  const rawPlans = isObj(raw.plans) ? raw.plans : {};
  const plans = { ...base.plans };
  for (const tier of TIER_IDS) {
    const p = rawPlans[tier];
    if (isObj(p) && isModelId(p.model) && isModelId(p.fallback)) plans[tier] = { model: p.model, fallback: p.fallback };
  }
  return { mode, freeModels: free.length > 0 ? free : base.freeModels, plans };
}
