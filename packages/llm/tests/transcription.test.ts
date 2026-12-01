import { describe, expect, it, vi } from "vitest";
import { GroqTranscriber, OpenRouterTranscriber, TranscriptionError, audioFormatFromMime } from "../src";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("formato de audio segun el tipo MIME de WhatsApp", () => {
  it("una nota de voz de WhatsApp (ogg con opus) se manda como ogg", () => {
    expect(audioFormatFromMime("audio/ogg; codecs=opus")).toBe("ogg");
    expect(audioFormatFromMime("AUDIO/OGG")).toBe("ogg");
  });
  it("reconoce los demas formatos y rechaza los que no soporta", () => {
    expect(audioFormatFromMime("audio/mpeg")).toBe("mp3");
    expect(audioFormatFromMime("audio/mp4")).toBe("m4a");
    expect(audioFormatFromMime("audio/aac")).toBe("aac");
    expect(audioFormatFromMime("audio/amr")).toBeNull();
    expect(audioFormatFromMime("image/png")).toBeNull();
    expect(audioFormatFromMime(undefined)).toBeNull();
  });
});

describe("OpenRouterTranscriber", () => {
  const audio = new Uint8Array([1, 2, 3, 4]);

  it("manda el audio en base64 con el formato y el idioma, y devuelve texto, duracion y costo", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ text: "  quiero una cita el jueves  ", usage: { seconds: 6.5, cost: 0.0004 } }));
    const t = new OpenRouterTranscriber({ apiKey: "CLAVE-SECRETA", fetch: fetchMock, appName: "Jovia" });
    const res = await t.transcribe({ audio, format: "ogg" });
    expect(res).toEqual({ text: "quiero una cita el jueves", model: "openai/whisper-large-v3-turbo", seconds: 6.5, costUsd: 0.0004 });

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://openrouter.ai/api/v1/audio/transcriptions");
    expect(init.headers.Authorization).toBe("Bearer CLAVE-SECRETA");
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({ model: "openai/whisper-large-v3-turbo", language: "es", input_audio: { data: Buffer.from(audio).toString("base64"), format: "ogg" } });
    expect(body.provider).toBeUndefined();
  });

  it("en negocios sensibles pide proveedores que no retienen datos y respeta el modelo configurado", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ text: "hola" }));
    const t = new OpenRouterTranscriber({ apiKey: "k", fetch: fetchMock, model: "openai/whisper-1", dataCollection: "deny" });
    const res = await t.transcribe({ audio, format: "mp3", language: "en" });
    expect(res).toMatchObject({ text: "hola", model: "openai/whisper-1", seconds: null, costUsd: 0 });
    const body = JSON.parse(fetchMock.mock.calls[0]![1].body);
    expect(body).toMatchObject({ model: "openai/whisper-1", language: "en", provider: { data_collection: "deny" } });
  });

  it("un error de la API o de red lanza TranscriptionError sin filtrar la clave", async () => {
    const t429 = new OpenRouterTranscriber({ apiKey: "CLAVE-SECRETA", fetch: vi.fn().mockResolvedValue(json({ error: { message: "limite" } }, 429)) });
    await expect(t429.transcribe({ audio, format: "ogg" })).rejects.toMatchObject({ name: "TranscriptionError", retryable: true });

    const t400 = new OpenRouterTranscriber({ apiKey: "CLAVE-SECRETA", fetch: vi.fn().mockResolvedValue(json({ error: { message: "formato" } }, 400)) });
    await expect(t400.transcribe({ audio, format: "ogg" })).rejects.toMatchObject({ retryable: false });

    const net = new OpenRouterTranscriber({ apiKey: "CLAVE-SECRETA", fetch: vi.fn().mockRejectedValue(new TypeError("boom CLAVE-SECRETA")) });
    const err = (await net.transcribe({ audio, format: "ogg" }).catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(TranscriptionError);
    expect(err.message).not.toContain("CLAVE-SECRETA");
  });
});

describe("GroqTranscriber (cupo gratuito)", () => {
  it("manda el audio como archivo multipart con el modelo y el idioma, y devuelve el texto sin costo", async () => {
    const fetchMock = vi.fn().mockResolvedValue(json({ text: " hola, quiero una cita " }));
    const t = new GroqTranscriber({ apiKey: "GSK-SECRETA", fetch: fetchMock });
    const res = await t.transcribe({ audio: new Uint8Array([9, 8, 7]), format: "ogg" });
    expect(res).toEqual({ text: "hola, quiero una cita", model: "groq/whisper-large-v3-turbo", seconds: null, costUsd: 0 });

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.groq.com/openai/v1/audio/transcriptions");
    expect(init.headers.Authorization).toBe("Bearer GSK-SECRETA");
    const form = init.body as FormData;
    expect(form.get("model")).toBe("whisper-large-v3-turbo");
    expect(form.get("language")).toBe("es");
    const file = form.get("file") as File;
    expect(file.name).toBe("audio.ogg");
    expect(file.type).toBe("audio/ogg");
    expect(file.size).toBe(3);
  });

  it("un error de la API o de red lanza TranscriptionError sin filtrar la clave", async () => {
    const limited = new GroqTranscriber({ apiKey: "GSK-SECRETA", fetch: vi.fn().mockResolvedValue(json({ error: { message: "rate limit" } }, 429)) });
    await expect(limited.transcribe({ audio: new Uint8Array([1]), format: "ogg" })).rejects.toMatchObject({ retryable: true });
    const net = new GroqTranscriber({ apiKey: "GSK-SECRETA", fetch: vi.fn().mockRejectedValue(new TypeError("boom GSK-SECRETA")) });
    const err = (await net.transcribe({ audio: new Uint8Array([1]), format: "ogg" }).catch((e: unknown) => e)) as Error;
    expect(err).toBeInstanceOf(TranscriptionError);
    expect(err.message).not.toContain("GSK-SECRETA");
  });
});
