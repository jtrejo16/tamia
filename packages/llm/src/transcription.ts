/**
 * Voz a texto con el endpoint de transcripcion de OpenRouter (`/audio/transcriptions`): misma clave que el resto de la IA,
 * sin servicios nuevos. Se usa para las notas de voz de WhatsApp.
 */

export const DEFAULT_TRANSCRIPTION_MODEL = "openai/whisper-large-v3-turbo";

/** Formatos de audio que acepta el endpoint. */
export type AudioFormat = "wav" | "mp3" | "flac" | "m4a" | "ogg" | "webm" | "aac";

export interface TranscribeRequest {
  audio: Uint8Array;
  format: AudioFormat;
  /** ISO-639-1. Sin valor, el modelo detecta el idioma. */
  language?: string;
  signal?: AbortSignal;
}

export interface TranscribeResult {
  text: string;
  model: string;
  /** Duracion del audio, si el proveedor la reporta. */
  seconds: number | null;
  /** Costo real reportado por OpenRouter, en dolares. */
  costUsd: number;
}

export interface Transcriber {
  transcribe(request: TranscribeRequest): Promise<TranscribeResult>;
}

export class TranscriptionError extends Error {
  constructor(
    message: string,
    readonly details: { status?: number; retryable: boolean },
  ) {
    super(message);
    this.name = "TranscriptionError";
  }
  get retryable(): boolean {
    return this.details.retryable;
  }
}

export interface OpenRouterTranscriberOptions {
  apiKey: string;
  model?: string;
  baseUrl?: string;
  appName?: string;
  appUrl?: string;
  /** "deny": solo proveedores que no retienen los datos (obligatorio en negocios de salud). */
  dataCollection?: "allow" | "deny";
  timeoutMs?: number;
  fetch?: typeof fetch;
}

/** Del tipo MIME que da WhatsApp al formato del endpoint; null si no lo soporta (por ejemplo AMR). */
export function audioFormatFromMime(mime: string | undefined | null): AudioFormat | null {
  const m = (mime ?? "").toLowerCase().split(";")[0]!.trim();
  switch (m) {
    case "audio/ogg":
    case "audio/opus":
    case "application/ogg":
      return "ogg";
    case "audio/mpeg":
    case "audio/mp3":
      return "mp3";
    case "audio/mp4":
    case "audio/x-m4a":
    case "audio/m4a":
      return "m4a";
    case "audio/aac":
      return "aac";
    case "audio/wav":
    case "audio/x-wav":
    case "audio/wave":
      return "wav";
    case "audio/webm":
      return "webm";
    case "audio/flac":
    case "audio/x-flac":
      return "flac";
    default:
      return null;
  }
}

export class OpenRouterTranscriber implements Transcriber {
  private readonly baseUrl: string;
  private readonly doFetch: typeof fetch;
  private readonly model: string;

  constructor(private readonly options: OpenRouterTranscriberOptions) {
    if (!options.apiKey) throw new Error("Falta OPENROUTER_API_KEY");
    this.baseUrl = (options.baseUrl ?? "https://openrouter.ai/api/v1").replace(/\/$/, "");
    this.doFetch = options.fetch ?? fetch;
    this.model = options.model?.trim() || DEFAULT_TRANSCRIPTION_MODEL;
  }

  async transcribe(request: TranscribeRequest): Promise<TranscribeResult> {
    const body: Record<string, unknown> = {
      model: this.model,
      input_audio: { data: Buffer.from(request.audio).toString("base64"), format: request.format },
      language: request.language ?? "es",
    };
    if (this.options.dataCollection === "deny") body.provider = { data_collection: "deny" };

    const timeout = AbortSignal.timeout(this.options.timeoutMs ?? 50_000);
    const signal = request.signal ? AbortSignal.any([timeout, request.signal]) : timeout;

    let response: Response;
    try {
      response = await this.doFetch(`${this.baseUrl}/audio/transcriptions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.options.apiKey}`,
          "Content-Type": "application/json",
          ...(this.options.appUrl ? { "HTTP-Referer": this.options.appUrl } : {}),
          ...(this.options.appName ? { "X-Title": this.options.appName } : {}),
        },
        body: JSON.stringify(body),
        signal,
      });
    } catch (e) {
      // Nunca se incluyen cabeceras (la clave) en el mensaje.
      throw new TranscriptionError(`Fallo de red con la transcripcion (${e instanceof Error ? e.name : "error"})`, { retryable: true });
    }

    const raw = await response.text();
    let json: { text?: unknown; usage?: { seconds?: unknown; cost?: unknown }; error?: { message?: string; code?: number | string } } = {};
    try {
      json = JSON.parse(raw);
    } catch {
      /* respuesta no JSON */
    }
    if (!response.ok || json.error) {
      const status = response.status;
      throw new TranscriptionError(`La transcripcion fallo (HTTP ${status}): ${json.error?.message ?? "sin detalle"}`, {
        status,
        retryable: status === 408 || status === 429 || status >= 500,
      });
    }
    const text = typeof json.text === "string" ? json.text.trim() : "";
    const seconds = typeof json.usage?.seconds === "number" ? json.usage.seconds : null;
    const costUsd = typeof json.usage?.cost === "number" ? json.usage.cost : 0;
    return { text, model: this.model, seconds, costUsd };
  }
}

export interface GroqTranscriberOptions {
  apiKey: string;
  /** Por defecto whisper-large-v3-turbo (el mismo Whisper, con cupo gratuito). */
  model?: string;
  baseUrl?: string;
  timeoutMs?: number;
  fetch?: typeof fetch;
}

const MIME_BY_FORMAT: Record<AudioFormat, string> = {
  wav: "audio/wav",
  mp3: "audio/mpeg",
  flac: "audio/flac",
  m4a: "audio/mp4",
  ogg: "audio/ogg",
  webm: "audio/webm",
  aac: "audio/aac",
};

/**
 * Voz a texto con Groq (API compatible con OpenAI, `multipart/form-data`): Whisper con un cupo gratuito, util mientras la
 * cuenta de OpenRouter no tiene saldo (su transcripcion exige al menos 0.50 USD). Groq no permite pedir que no retenga
 * los datos: por eso el sistema no lo usa con negocios de salud (ver `dataCollectionFor`).
 */
export class GroqTranscriber implements Transcriber {
  private readonly baseUrl: string;
  private readonly doFetch: typeof fetch;
  private readonly model: string;

  constructor(private readonly options: GroqTranscriberOptions) {
    if (!options.apiKey) throw new Error("Falta GROQ_API_KEY");
    this.baseUrl = (options.baseUrl ?? "https://api.groq.com/openai/v1").replace(/\/$/, "");
    this.doFetch = options.fetch ?? fetch;
    this.model = options.model?.trim() || "whisper-large-v3-turbo";
  }

  async transcribe(request: TranscribeRequest): Promise<TranscribeResult> {
    const form = new FormData();
    form.append("file", new Blob([request.audio as BlobPart], { type: MIME_BY_FORMAT[request.format] }), `audio.${request.format}`);
    form.append("model", this.model);
    form.append("language", request.language ?? "es");
    form.append("response_format", "json");

    const timeout = AbortSignal.timeout(this.options.timeoutMs ?? 50_000);
    const signal = request.signal ? AbortSignal.any([timeout, request.signal]) : timeout;

    let response: Response;
    try {
      response = await this.doFetch(`${this.baseUrl}/audio/transcriptions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.options.apiKey}` },
        body: form,
        signal,
      });
    } catch (e) {
      throw new TranscriptionError(`Fallo de red con la transcripcion (${e instanceof Error ? e.name : "error"})`, { retryable: true });
    }

    const raw = await response.text();
    let json: { text?: unknown; error?: { message?: string } } = {};
    try {
      json = JSON.parse(raw);
    } catch {
      /* respuesta no JSON */
    }
    if (!response.ok || json.error) {
      const status = response.status;
      throw new TranscriptionError(`La transcripcion fallo (HTTP ${status}): ${json.error?.message ?? "sin detalle"}`, {
        status,
        retryable: status === 408 || status === 429 || status >= 500,
      });
    }
    return { text: typeof json.text === "string" ? json.text.trim() : "", model: `groq/${this.model}`, seconds: null, costUsd: 0 };
  }
}
