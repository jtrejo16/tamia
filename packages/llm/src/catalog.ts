/**
 * Catalogo de modelos de OpenRouter (nombre, precio, si son gratuitos y si llaman herramientas) para que el operador
 * elija con el precio a la vista, y una prueba rapida de que un modelo contesta y llama herramientas.
 */

export interface CatalogModel {
  id: string;
  name: string;
  /** Dolares por millon de tokens. */
  promptPerM: number;
  completionPerM: number;
  free: boolean;
  /** Soporta llamadas a herramientas: el asistente las necesita para consultar precios, agendar, etc. */
  tools: boolean;
  contextLength: number | null;
}

const num = (v: unknown): number => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) && n >= 0 ? n : 0;
};

/** Convierte la respuesta de /models de OpenRouter. Ignora lo que no tenga forma de modelo de texto. */
export function parseCatalog(json: unknown): CatalogModel[] {
  const data = (json as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return [];
  const out: CatalogModel[] = [];
  for (const raw of data) {
    const m = raw as Record<string, unknown>;
    if (typeof m?.id !== "string") continue;
    const arch = (m.architecture ?? {}) as { output_modalities?: unknown };
    if (Array.isArray(arch.output_modalities) && !arch.output_modalities.includes("text")) continue;
    const pricing = (m.pricing ?? {}) as Record<string, unknown>;
    const promptPerM = num(pricing.prompt) * 1e6;
    const completionPerM = num(pricing.completion) * 1e6;
    const params = Array.isArray(m.supported_parameters) ? (m.supported_parameters as unknown[]) : [];
    out.push({
      id: m.id,
      name: typeof m.name === "string" ? m.name : m.id,
      promptPerM: Math.round(promptPerM * 1000) / 1000,
      completionPerM: Math.round(completionPerM * 1000) / 1000,
      free: m.id.endsWith(":free") || (promptPerM === 0 && completionPerM === 0),
      tools: params.includes("tools"),
      contextLength: typeof m.context_length === "number" ? m.context_length : null,
    });
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

/** Un turno tipico del asistente: ~2.5 llamadas de ~6.4 mil tokens de entrada y ~210 de salida (medido en las pruebas). */
export const TYPICAL_TURN = { tokensIn: 16_000, tokensOut: 525 } as const;

/** Costo estimado en dolares de un mensaje de cliente con ese modelo. */
export function estimateTurnCostUsd(m: Pick<CatalogModel, "promptPerM" | "completionPerM">, turn = TYPICAL_TURN): number {
  return (turn.tokensIn * m.promptPerM + turn.tokensOut * m.completionPerM) / 1e6;
}

export interface ProbeResult {
  ok: boolean;
  /** Milisegundos que tardo en contestar. */
  ms: number;
  /** Llamo a la herramienta que se le ofrecio (lo que necesita el asistente). */
  toolCall: boolean;
  error?: string;
}

/**
 * Pide al modelo una cosa chica que exige llamar una herramienta. Sirve para saber, en segundos, si el modelo contesta hoy
 * (los gratuitos se caen) y si maneja herramientas.
 */
export async function probeModel(options: { apiKey: string; model: string; baseUrl?: string; timeoutMs?: number; fetch?: typeof fetch }): Promise<ProbeResult> {
  const doFetch = options.fetch ?? fetch;
  const started = Date.now();
  try {
    const res = await doFetch(`${(options.baseUrl ?? "https://openrouter.ai/api/v1").replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${options.apiKey}`, "Content-Type": "application/json", "X-Title": "Jovia (prueba de modelo)" },
      body: JSON.stringify({
        model: options.model,
        messages: [
          { role: "system", content: "Eres recepcionista. Para precios usa SIEMPRE la herramienta consultar_precios." },
          { role: "user", content: "Hola, ¿cuánto cuesta una limpieza dental?" },
        ],
        tools: [
          {
            type: "function",
            function: {
              name: "consultar_precios",
              description: "Precios de los servicios",
              parameters: { type: "object", properties: { servicio: { type: "string" } }, required: ["servicio"] },
            },
          },
        ],
        tool_choice: "auto",
        max_tokens: 300,
      }),
      signal: AbortSignal.timeout(options.timeoutMs ?? 30_000),
    });
    const json = (await res.json().catch(() => ({}))) as {
      error?: { message?: string; code?: number | string };
      choices?: Array<{ message?: { content?: string | null; tool_calls?: unknown[] } }>;
    };
    const ms = Date.now() - started;
    if (!res.ok || json.error) {
      const code = json.error?.code ?? res.status;
      const hint = String(code) === "429" ? "limite del proveedor (429)" : json.error?.message ? json.error.message.slice(0, 120) : `HTTP ${res.status}`;
      return { ok: false, ms, toolCall: false, error: hint };
    }
    const message = json.choices?.[0]?.message;
    const toolCall = Array.isArray(message?.tool_calls) && message!.tool_calls!.length > 0;
    if (!toolCall && !message?.content) return { ok: false, ms, toolCall: false, error: "contesto vacio" };
    return { ok: true, ms, toolCall };
  } catch (e) {
    const timedOut = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    return { ok: false, ms: Date.now() - started, toolCall: false, error: timedOut ? "no contesto a tiempo" : "sin conexion con OpenRouter" };
  }
}
