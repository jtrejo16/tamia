import { OpenRouterProvider } from "./openrouter";
import { MODEL_TIERS, parseLlmMode, type LlmMode, type ModelTier } from "./models";
import { TIER_IDS, defaultModelSettings, parseModelSettings, type ModelSettings } from "./settings";
import { LLMError, type ChatRequest, type ChatResponse, type LLMProvider } from "./types";

export interface ManagedLLMOptions {
  apiKey: string;
  /** LLM_MODE del servidor: manda solo si el operador no fijo un modo en sus ajustes. */
  envMode?: string;
  /** Fuerza el modo (por ejemplo el probador publico, que SIEMPRE es gratuito sin importar los ajustes). */
  forceMode?: LlmMode;
  /** Lee los ajustes guardados (JSON crudo o null). Si falla se usa la ultima copia o los valores de fabrica. */
  loadSettings: () => Promise<unknown>;
  appName?: string;
  appUrl?: string;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** Cuanto se recuerdan los ajustes antes de volver a leerlos (30 s: un cambio del operador se nota casi enseguida). */
  settingsTtlMs?: number;
  /** Espera por cada modelo gratuito: los sanos contestan en 1 a 5 s, asi que los que se cuelgan se saltan pronto. */
  freeTimeoutMs?: number;
  paidTimeoutMs?: number;
  now?: () => number;
}

/**
 * Proveedor de IA que obedece los ajustes del operador:
 *  - modo GRATUITO: prueba los modelos de la cadena en orden y se queda con el primero que conteste (sin esperar ni reintentar
 *    mucho en uno que falla: pasa al siguiente);
 *  - modo de PAGO: cada negocio guarda un nivel (economico, balanceado o premium) y aqui se traduce al modelo que el operador
 *    eligio para ese plan, con su modelo de respaldo.
 */
export class ManagedLLM implements LLMProvider {
  private cache: { at: number; value: ModelSettings } | null = null;
  private readonly free: OpenRouterProvider;
  private readonly paid: OpenRouterProvider;

  constructor(private readonly options: ManagedLLMOptions) {
    const common = { apiKey: options.apiKey, appName: options.appName, appUrl: options.appUrl, fetch: options.fetch, sleep: options.sleep, rateLimitRetries: 0 };
    this.free = new OpenRouterProvider({ ...common, timeoutMs: options.freeTimeoutMs ?? 30_000 });
    this.paid = new OpenRouterProvider({ ...common, timeoutMs: options.paidTimeoutMs ?? 45_000 });
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  /** Ajustes vigentes (con memoria de unos segundos). Nunca lanza: ante un fallo usa lo ultimo que se supo o los de fabrica. */
  async settings(): Promise<ModelSettings> {
    const ttl = this.options.settingsTtlMs ?? 30_000;
    if (this.cache && this.now() - this.cache.at < ttl) return this.cache.value;
    try {
      const value = parseModelSettings(await this.options.loadSettings());
      this.cache = { at: this.now(), value };
      return value;
    } catch {
      const value = this.cache?.value ?? defaultModelSettings();
      // Se reintenta pronto (10 s) en vez de esperar todo el tiempo de memoria.
      this.cache = { at: this.now() - Math.max(0, ttl - 10_000), value };
      return value;
    }
  }

  /** Olvida la copia de los ajustes (por ejemplo justo despues de que el operador los cambia desde este mismo servicio). */
  refresh(): void {
    this.cache = null;
  }

  /** Modo efectivo: el forzado, o el de los ajustes, o el del servidor. */
  async mode(): Promise<LlmMode> {
    if (this.options.forceMode) return this.options.forceMode;
    const s = await this.settings();
    return s.mode ?? parseLlmMode(this.options.envMode);
  }

  async chat(request: ChatRequest): Promise<ChatResponse> {
    const s = await this.settings();
    const mode = this.options.forceMode ?? s.mode ?? parseLlmMode(this.options.envMode);
    return mode === "free" ? this.chatFree(request, s) : this.chatPaid(request, s);
  }

  private async chatFree(request: ChatRequest, s: ModelSettings): Promise<ChatResponse> {
    let last: unknown = null;
    for (const [i, model] of s.freeModels.entries()) {
      if (request.signal?.aborted) break;
      try {
        const res = await this.free.chat({
          ...request,
          model,
          fallbackModel: undefined,
          // "deny" excluiria a todos los proveedores gratuitos (ninguno garantiza no retener datos).
          dataCollection: "allow",
        });
        return { ...res, usedFallback: i > 0 };
      } catch (e) {
        last = e;
      }
    }
    throw last instanceof LLMError ? last : new LLMError("Ningun modelo gratuito contesto", { retryable: true });
  }

  private chatPaid(request: ChatRequest, s: ModelSettings): Promise<ChatResponse> {
    const tier = tierOfModel(request.model, s);
    if (!tier) return this.paid.chat(request);
    return this.paid.chat({ ...request, model: s.plans[tier].model, fallbackModel: s.plans[tier].fallback });
  }
}

/** Nivel de un modelo guardado en el negocio: el de fabrica de ese nivel o el que el operador puso hoy. null si es otro. */
export function tierOfModel(model: string, s: ModelSettings): ModelTier | null {
  return TIER_IDS.find((t) => MODEL_TIERS[t].model === model) ?? TIER_IDS.find((t) => s.plans[t].model === model) ?? null;
}
