/** Cliente minimo de la WhatsApp Cloud API (Graph API). Solo lo que el sistema necesita. */

export type SendFailureKind =
  | "auth" // token vencido o revocado: reconectar el canal
  | "window" // fuera de la ventana de 24 h: solo plantillas
  | "recipient" // numero invalido, no esta en WhatsApp o no autorizado (numero de prueba)
  | "rate" // limite de velocidad: reintentar con espera
  | "server" // falla de Meta o de red: reintentar
  | "other";

export class WhatsAppApiError extends Error {
  constructor(
    message: string,
    readonly details: { status?: number; code?: number; subcode?: number; kind: SendFailureKind },
  ) {
    super(message);
    this.name = "WhatsAppApiError";
  }
  get kind(): SendFailureKind {
    return this.details.kind;
  }
  get code(): number | undefined {
    return this.details.code;
  }
  /** Vale la pena reintentar el mismo mensaje mas tarde. */
  get retryable(): boolean {
    return this.details.kind === "rate" || this.details.kind === "server";
  }
}

/** Traduce el error de la Graph API a una categoria accionable. */
export function classifyGraphError(status: number | undefined, code: number | undefined): SendFailureKind {
  if (status === 401 || code === 190 || code === 102) return "auth";
  if (code === 131047 || code === 131051) return "window";
  if (code === 131026 || code === 131030 || code === 131021 || code === 1013) return "recipient";
  if (code === 130429 || code === 80007 || code === 4 || code === 17 || code === 32 || code === 613 || status === 429) {
    return "rate";
  }
  if (status === undefined || status >= 500 || code === 131000 || code === 2) return "server";
  return "other";
}

export interface WhatsAppClientOptions {
  accessToken: string;
  phoneNumberId: string;
  apiVersion?: string;
  baseUrl?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export class WhatsAppClient {
  private readonly base: string;
  private readonly doFetch: typeof fetch;

  constructor(private readonly options: WhatsAppClientOptions) {
    if (!options.accessToken) throw new Error("Falta el token de acceso de WhatsApp");
    if (!options.phoneNumberId) throw new Error("Falta el phone_number_id");
    this.base = `${(options.baseUrl ?? "https://graph.facebook.com").replace(/\/$/, "")}/${options.apiVersion ?? "v23.0"}`;
    this.doFetch = options.fetch ?? fetch;
  }

  /** Envia texto. `to` = wa_id (solo digitos). Devuelve el wamid asignado por Meta. */
  async sendText(to: string, body: string): Promise<{ wamid: string }> {
    return this.send({ to, type: "text", text: { body, preview_url: false } });
  }

  async sendLocation(
    to: string,
    location: { latitude: number; longitude: number; name?: string; address?: string },
  ): Promise<{ wamid: string }> {
    return this.send({ to, type: "location", location });
  }

  /**
   * Mensaje con el boton «Enviar ubicacion»: al tocarlo, WhatsApp abre el mapa para que el cliente marque su punto y
   * lo manda como un mensaje de ubicacion normal. Solo dentro de la ventana de 24 horas (es una respuesta).
   */
  async sendLocationRequest(to: string, body: string): Promise<{ wamid: string }> {
    return this.send({
      to,
      type: "interactive",
      interactive: { type: "location_request_message", body: { text: body.slice(0, 1024) }, action: { name: "send_location" } },
    });
  }

  /**
   * Envia una foto: primero la sube a WhatsApp (POST /{phone_number_id}/media) y luego la manda por su id.
   * Asi no hace falta una URL publica. WhatsApp acepta JPEG y PNG de hasta 5 MB.
   */
  async sendImage(to: string, image: { data: Uint8Array; mimeType: string; caption?: string }): Promise<{ wamid: string }> {
    const mediaId = await this.uploadMedia(image.data, image.mimeType);
    return this.send({ to, type: "image", image: { id: mediaId, ...(image.caption ? { caption: image.caption.slice(0, 1024) } : {}) } });
  }

  /** Sube un archivo a WhatsApp y devuelve su id (vale 30 dias). */
  async uploadMedia(data: Uint8Array, mimeType: string): Promise<string> {
    const form = new FormData();
    form.append("messaging_product", "whatsapp");
    form.append("type", mimeType);
    form.append("file", new Blob([new Uint8Array(data)], { type: mimeType }), mimeType === "image/png" ? "foto.png" : "foto.jpg");
    let response: Response;
    try {
      response = await this.doFetch(`${this.base}/${this.options.phoneNumberId}/media`, {
        method: "POST",
        headers: { Authorization: `Bearer ${this.options.accessToken}` },
        body: form,
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 30_000),
      });
    } catch (e) {
      throw new WhatsAppApiError(`Fallo de red con WhatsApp (${e instanceof Error ? e.name : "error"})`, { kind: "server" });
    }
    const json = (await response.json().catch(() => ({}))) as { id?: string; error?: { message?: string; code?: number; error_subcode?: number } };
    if (!response.ok || json.error || !json.id) {
      const code = json.error?.code;
      throw new WhatsAppApiError(`WhatsApp rechazo la foto (HTTP ${response.status}${code ? `, codigo ${code}` : ""}): ${json.error?.message ?? "sin detalle"}`, {
        status: response.status,
        code,
        subcode: json.error?.error_subcode,
        kind: classifyGraphError(response.status, code),
      });
    }
    return json.id;
  }

  /**
   * Envia una plantilla aprobada. `bodyParams` llena {{1}}, {{2}}...; `buttonPayloads` son los
   * identificadores de los botones de respuesta rapida, en orden (vuelven en la respuesta).
   */
  async sendTemplate(
    to: string,
    template: { name: string; language: string; bodyParams: string[]; buttonPayloads?: string[] },
  ): Promise<{ wamid: string }> {
    const components: Array<Record<string, unknown>> = [];
    if (template.bodyParams.length > 0) {
      components.push({
        type: "body",
        parameters: template.bodyParams.map((text) => ({ type: "text", text })),
      });
    }
    (template.buttonPayloads ?? []).forEach((payload, index) => {
      components.push({
        type: "button",
        sub_type: "quick_reply",
        index: String(index),
        parameters: [{ type: "payload", payload }],
      });
    });
    return this.send({
      to,
      type: "template",
      template: { name: template.name, language: { code: template.language }, components },
    });
  }

  /** Marca el mensaje como leido (palomitas azules). Mejor esfuerzo: no lanza. */
  async markRead(wamid: string): Promise<void> {
    try {
      await this.post({ status: "read", message_id: wamid });
    } catch {
      /* no es critico */
    }
  }

  /**
   * Baja un archivo que mando el cliente (nota de voz, imagen...). Son dos pasos de la Graph API: el id da una URL
   * temporal y esa URL se descarga con el mismo token. Rechaza lo que pese mas de `maxBytes` (sin bajarlo si Meta ya
   * informa el tamano) para que un archivo enorme no llene la memoria del servicio.
   */
  async downloadMedia(mediaId: string, options: { maxBytes?: number } = {}): Promise<{ data: Uint8Array; mimeType: string }> {
    const maxBytes = options.maxBytes ?? 10 * 1024 * 1024;
    const headers = { Authorization: `Bearer ${this.options.accessToken}` };
    const signal = () => AbortSignal.timeout(this.options.timeoutMs ?? 15_000);
    const network = (e: unknown) =>
      new WhatsAppApiError(`Fallo de red con WhatsApp (${e instanceof Error ? e.name : "error"})`, { kind: "server" });
    const rejected = (what: string, response: Response, code?: number) =>
      new WhatsAppApiError(`WhatsApp rechazo ${what} (HTTP ${response.status}${code ? `, codigo ${code}` : ""})`, {
        status: response.status,
        code,
        kind: classifyGraphError(response.status, code),
      });

    // 1) Metadatos: URL temporal, tipo y tamano.
    let meta: Response;
    try {
      meta = await this.doFetch(`${this.base}/${encodeURIComponent(mediaId)}`, { headers, signal: signal() });
    } catch (e) {
      throw network(e);
    }
    const metaJson = (await meta.json().catch(() => ({}))) as { url?: string; mime_type?: string; file_size?: number; error?: { code?: number } };
    if (!meta.ok || metaJson.error || !metaJson.url) throw rejected("la consulta del archivo", meta, metaJson.error?.code);
    if (typeof metaJson.file_size === "number" && metaJson.file_size > maxBytes) {
      throw new WhatsAppApiError(`El archivo pesa ${metaJson.file_size} bytes; el maximo es ${maxBytes}`, { kind: "other" });
    }

    // 2) Descarga del archivo.
    let file: Response;
    try {
      file = await this.doFetch(metaJson.url, { headers, signal: signal() });
    } catch (e) {
      throw network(e);
    }
    if (!file.ok) throw rejected("la descarga del archivo", file);
    const data = new Uint8Array(await file.arrayBuffer());
    if (data.byteLength > maxBytes) {
      throw new WhatsAppApiError(`El archivo pesa ${data.byteLength} bytes; el maximo es ${maxBytes}`, { kind: "other" });
    }
    return { data, mimeType: metaJson.mime_type ?? file.headers.get("content-type") ?? "application/octet-stream" };
  }

  private async send(payload: Record<string, unknown>): Promise<{ wamid: string }> {
    const json = (await this.post({ recipient_type: "individual", ...payload })) as {
      messages?: Array<{ id?: string }>;
    };
    const wamid = json.messages?.[0]?.id;
    if (!wamid) {
      throw new WhatsAppApiError("Meta acepto la peticion pero no devolvio el id del mensaje", { kind: "server" });
    }
    return { wamid };
  }

  private async post(body: Record<string, unknown>): Promise<unknown> {
    let response: Response;
    try {
      response = await this.doFetch(`${this.base}/${this.options.phoneNumberId}/messages`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.options.accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ messaging_product: "whatsapp", ...body }),
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 15_000),
      });
    } catch (e) {
      // Nunca se incluye el token ni las cabeceras en el mensaje.
      throw new WhatsAppApiError(`Fallo de red con WhatsApp (${e instanceof Error ? e.name : "error"})`, {
        kind: "server",
      });
    }

    const raw = await response.text();
    let json: { error?: { message?: string; code?: number; error_subcode?: number } } = {};
    try {
      json = JSON.parse(raw);
    } catch {
      /* respuesta no JSON */
    }
    if (!response.ok || json.error) {
      const code = json.error?.code;
      throw new WhatsAppApiError(
        `WhatsApp rechazo el envio (HTTP ${response.status}${code ? `, codigo ${code}` : ""}): ${json.error?.message ?? "sin detalle"}`,
        {
          status: response.status,
          code,
          subcode: json.error?.error_subcode,
          kind: classifyGraphError(response.status, code),
        },
      );
    }
    return json;
  }
}
