import type { InboundJobData } from "@empleado/channels";
import { contacts, conversations, messages, subscriptions, tenants, usageEvents } from "@empleado/db";
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { noLock } from "../src/lock";
import { createInboundProcessor, type InboundDeps } from "../src/processors/inbound";
import { unlimited } from "../src/ratelimit";
import { FakeLLM, NOW, dropWorld, makeWorld, openDbs, type Dbs, type World, type Step } from "./helpers";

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

async function setup(steps?: Step[], limiter = unlimited, transcribeAudio?: InboundDeps["transcribeAudio"]) {
  const w = await makeWorld(dbs.owner, { lastInboundAt: null });
  worlds.push(w);
  const llm = new FakeLLM(steps);
  const enqueued: Array<{ tenantId: string; messageId: string }> = [];
  const process = createInboundProcessor({
    db: dbs.app.db,
    llm,
    enqueueOutbound: async (job) => void enqueued.push(job),
    lock: noLock,
    limiter,
    transcribeAudio,
    now: () => NOW,
  });
  const job = (over: Partial<InboundJobData["message"]> = {}, extra: Partial<InboundJobData> = {}): InboundJobData => ({
    tenantId: w.tenantId,
    channelId: w.channelId,
    phoneNumberId: w.phoneNumberId,
    contactName: "Ana",
    message: { id: `wamid.${Math.random().toString(36).slice(2)}`, from: w.waId, timestamp: 1767225600, type: "text", text: "Hola", ...over },
    ...extra,
  });
  return { w, llm, enqueued, process, job };
}

describe("procesador de mensajes entrantes", () => {
  it("atiende el mensaje, guarda la conversacion y encola el envio de la respuesta", async () => {
    const { w, llm, enqueued, process, job } = await setup([{ text: "¡Hola! Soy Sonri." }]);
    const result = await process(job({ id: "wamid.PRIMERO", text: "Hola, buenas tardes" }));

    expect(result).toMatchObject({ status: "processed", action: "send" });
    expect(enqueued).toHaveLength(1);
    expect(enqueued[0]!.tenantId).toBe(w.tenantId);

    // El cliente (ya existente) conserva su conversacion y se guarda el apodo de WhatsApp.
    const [contact] = await dbs.owner.db.select().from(contacts).where(eq(contacts.id, w.contactId));
    expect((contact!.profile as Record<string, unknown>).whatsapp_name).toBe("Ana");

    const rows = await dbs.owner.db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, w.conversationId))
      .orderBy(asc(messages.createdAt));
    expect(rows.map((r) => [r.direction, r.body, r.status])).toEqual([
      ["in", "Hola, buenas tardes", "received"],
      ["out", "¡Hola! Soy Sonri.", "queued"],
    ]);
    expect(rows[0]!.externalId).toBe("wamid.PRIMERO");
    expect(llm.requests).toHaveLength(1);
  });

  it("crea el contacto y la conversacion de un cliente NUEVO en el canal correcto", async () => {
    const { w, process, job } = await setup();
    const result = await process(job({ from: "5219990001111" }, { contactName: "Beto" }));
    expect(result.status).toBe("processed");

    const [contact] = await dbs.owner.db
      .select()
      .from(contacts)
      .where(and(eq(contacts.tenantId, w.tenantId), eq(contacts.phoneE164, "+5219990001111")));
    expect(contact).toBeTruthy();
    expect((contact!.profile as Record<string, unknown>).whatsapp_name).toBe("Beto");
    expect(contact!.displayName).toBeNull(); // el apodo NO se toma como nombre real

    const [conv] = await dbs.owner.db.select().from(conversations).where(eq(conversations.contactId, contact!.id));
    expect(conv!.channelId).toBe(w.channelId);
    expect(conv!.lastInboundAt).toBeTruthy();
  });

  it("un mensaje repetido (reintento de Meta) no genera una segunda respuesta", async () => {
    const { llm, enqueued, process, job } = await setup();
    const same = job({ id: "wamid.REPETIDO" });
    await process(same);
    const again = await process(same);
    expect(again).toMatchObject({ status: "processed", action: "none", reason: "duplicate", queued: [] });
    expect(llm.requests).toHaveLength(1);
    expect(enqueued).toHaveLength(1);
  });

  it("coexistencia: lo que el dueño escribe desde su celular se guarda y pausa al asistente", async () => {
    const limiter = { allow: vi.fn().mockResolvedValue(true) };
    const { w, llm, enqueued, process, job } = await setup([{ text: "no deberia salir" }], limiter);
    const echo = job({ id: "wamid.DUENO1", text: "Hola Ana, yo te atiendo", timestamp: Math.floor(NOW.getTime() / 1000) }, { fromOwner: true });
    const result = await process(echo);
    expect(result).toMatchObject({ status: "processed", action: "none", reason: "owner_message", queued: [] });
    expect(limiter.allow).not.toHaveBeenCalled();

    const [saved] = await dbs.owner.db.select().from(messages).where(and(eq(messages.conversationId, w.conversationId), eq(messages.externalId, "wamid.DUENO1")));
    expect(saved).toMatchObject({ direction: "out", sender: "human", body: "Hola Ana, yo te atiendo", status: "sent" });
    const [conv] = await dbs.owner.db.select().from(conversations).where(eq(conversations.id, w.conversationId));
    expect(conv!.state).toBe("human");
    expect(conv!.assignedUserId).toBeNull();

    // El cliente contesta: el asistente no interviene mientras el dueño atiende.
    const reply = await process(job({ text: "Perfecto, gracias" }));
    expect(reply).toMatchObject({ status: "processed", action: "none", reason: "human_has_control" });
    expect(llm.requests).toHaveLength(0);
    expect(enqueued).toHaveLength(0);
  });

  it("coexistencia: un eco repetido no se guarda dos veces", async () => {
    const { w, process, job } = await setup();
    const echo = job({ id: "wamid.DUENO2", text: "Va" }, { fromOwner: true });
    await process(echo);
    await process(echo);
    const rows = await dbs.owner.db.select().from(messages).where(and(eq(messages.conversationId, w.conversationId), eq(messages.externalId, "wamid.DUENO2")));
    expect(rows).toHaveLength(1);
  });

  it("el limite por cliente corta antes de gastar IA", async () => {
    const limiter = { allow: vi.fn().mockResolvedValue(false) };
    const { llm, enqueued, process, job, w } = await setup(undefined, limiter);
    const result = await process(job({ from: "5219990002222" }));
    expect(result).toEqual({ status: "skipped", reason: "rate_limited" });
    expect(llm.requests).toHaveLength(0);
    expect(enqueued).toHaveLength(0);
    const rows = await dbs.owner.db.select().from(contacts).where(and(eq(contacts.tenantId, w.tenantId), eq(contacts.phoneE164, "+5219990002222")));
    expect(rows).toHaveLength(0);
    expect(limiter.allow).toHaveBeenCalledWith(`inbound:${w.tenantId}:5219990002222`, 30, 3600);
  });

  it("si una persona tiene el control, guarda el mensaje pero el asistente no responde", async () => {
    const { w, llm, enqueued, process, job } = await setup();
    await dbs.owner.db.update(conversations).set({ state: "human" }).where(eq(conversations.id, w.conversationId));
    const result = await process(job({ text: "¿hay alguien?" }));
    expect(result).toMatchObject({ status: "processed", action: "none", reason: "human_has_control" });
    expect(llm.requests).toHaveLength(0);
    expect(enqueued).toHaveLength(0);
    const inbound = await dbs.owner.db
      .select()
      .from(messages)
      .where(and(eq(messages.conversationId, w.conversationId), eq(messages.direction, "in")));
    expect(inbound).toHaveLength(1);
  });

  it("una imagen sin leyenda llega al agente como aviso y guarda la referencia al archivo", async () => {
    const { w, llm, process, job } = await setup();
    await process(job({ id: "wamid.IMG", type: "image", text: "", mediaId: "MEDIA123", mimeType: "image/jpeg" }));
    const [row] = await dbs.owner.db.select().from(messages).where(and(eq(messages.conversationId, w.conversationId), eq(messages.externalId, "wamid.IMG")));
    expect(row).toMatchObject({ type: "image", mediaUrl: "wa-media:MEDIA123" });
    const lastUser = llm.requests[0]!.messages.filter((m) => m.role === "user").at(-1);
    expect(lastUser!.content).toContain("imagen");
  });

  it("una nota de voz se guarda como audio y el agente sabe que no pudo transcribirse", async () => {
    const { w, llm, process, job } = await setup();
    await process(job({ id: "wamid.AUD", type: "audio", text: "", mediaId: "MEDIA9" }));
    const [row] = await dbs.owner.db.select().from(messages).where(and(eq(messages.conversationId, w.conversationId), eq(messages.externalId, "wamid.AUD")));
    expect(row!.type).toBe("audio");
    expect(JSON.stringify(llm.requests[0]!.messages)).toContain("Nota de voz");
  });

  it("con transcripcion, la nota de voz llega al agente como texto y se registra el consumo", async () => {
    const transcribe = vi.fn().mockResolvedValue({ text: "quiero una cita el jueves por la tarde", model: "openai/whisper-large-v3-turbo", seconds: 7.5, costUsd: 0.0006 });
    const { w, llm, enqueued, process, job } = await setup([{ text: "¡Claro! Tengo el jueves a las 4." }], unlimited, transcribe);
    const result = await process(job({ id: "wamid.VOZ", type: "audio", text: "", mediaId: "MEDIA9", mimeType: "audio/ogg; codecs=opus" }));
    expect(result).toMatchObject({ status: "processed", action: "send" });
    expect(enqueued).toHaveLength(1);
    expect(transcribe).toHaveBeenCalledTimes(1);

    const [row] = await dbs.owner.db.select().from(messages).where(and(eq(messages.conversationId, w.conversationId), eq(messages.externalId, "wamid.VOZ")));
    expect(row).toMatchObject({ type: "audio", transcript: "quiero una cita el jueves por la tarde", mediaUrl: "wa-media:MEDIA9" });
    const lastUser = llm.requests[0]!.messages.filter((m) => m.role === "user").at(-1);
    expect(lastUser!.content).toContain("[Nota de voz transcrita] quiero una cita el jueves por la tarde");

    const usage = await dbs.owner.db.select().from(usageEvents).where(and(eq(usageEvents.tenantId, w.tenantId), eq(usageEvents.kind, "transcription")));
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({ model: "openai/whisper-large-v3-turbo", costUsdMicros: 600, refMessageId: row!.id, meta: { seconds: 7.5 } });
  });

  it("si la transcripcion falla o no devuelve texto, el audio se guarda y el agente sigue sabiendo que no se pudo transcribir", async () => {
    for (const transcribe of [vi.fn().mockRejectedValue(new Error("sin servicio")), vi.fn().mockResolvedValue(null), vi.fn().mockResolvedValue({ text: "", model: "m", seconds: null, costUsd: 0 })]) {
      const { w, llm, enqueued, process, job } = await setup(undefined, unlimited, transcribe);
      const result = await process(job({ id: "wamid.VOZ2", type: "audio", text: "", mediaId: "M", mimeType: "audio/ogg" }));
      expect(result).toMatchObject({ status: "processed", action: "send" });
      expect(enqueued).toHaveLength(1);
      const [row] = await dbs.owner.db.select().from(messages).where(and(eq(messages.conversationId, w.conversationId), eq(messages.externalId, "wamid.VOZ2")));
      expect(row!.transcript).toBeNull();
      expect(JSON.stringify(llm.requests[0]!.messages)).toContain("no se pudo transcribir");
      const usage = await dbs.owner.db.select().from(usageEvents).where(and(eq(usageEvents.tenantId, w.tenantId), eq(usageEvents.kind, "transcription")));
      expect(usage).toHaveLength(0);
    }
  });

  it("solo se transcriben audios de WhatsApp: un texto o una imagen no llaman al servicio de voz", async () => {
    const transcribe = vi.fn().mockResolvedValue({ text: "x", model: "m", seconds: 1, costUsd: 0 });
    const { process, job } = await setup(undefined, unlimited, transcribe);
    await process(job({ id: "wamid.T1", text: "Hola" }));
    await process(job({ id: "wamid.I1", type: "image", text: "", mediaId: "MI", mimeType: "image/jpeg" }));
    expect(transcribe).not.toHaveBeenCalled();
  });

  it("si el negocio no tiene acceso, no se gasta en transcribir", async () => {
    const transcribe = vi.fn().mockResolvedValue({ text: "hola", model: "m", seconds: 1, costUsd: 0 });
    const { w, process, job } = await setup(undefined, unlimited, transcribe);
    await dbs.owner.db.update(tenants).set({ status: "pending" }).where(eq(tenants.id, w.tenantId));
    await process(job({ id: "wamid.VOZ3", type: "audio", text: "", mediaId: "M", mimeType: "audio/ogg" }));
    expect(transcribe).not.toHaveBeenCalled();
  });

  it("si el agente envia la ubicacion, se encolan dos envios y el texto va primero", async () => {
    const { w, enqueued, process, job } = await setup([
      { tools: [{ name: "enviar_ubicacion", args: {} }] },
      { text: "Aquí estamos." },
    ]);
    await process(job({ text: "¿dónde están?" }));
    expect(enqueued).toHaveLength(2);
    const rows = await dbs.owner.db.select().from(messages).where(and(eq(messages.conversationId, w.conversationId), eq(messages.direction, "out")));
    const byId = Object.fromEntries(rows.map((r) => [r.id, r.type]));
    expect(enqueued.map((e) => byId[e.messageId])).toEqual(["text", "location"]);
  });

  it("en modo copiloto no encola envios: deja un borrador", async () => {
    const w = await makeWorld(dbs.owner, { autonomy: "copilot", lastInboundAt: null });
    worlds.push(w);
    const enqueued: unknown[] = [];
    const process = createInboundProcessor({
      db: dbs.app.db,
      llm: new FakeLLM(),
      enqueueOutbound: async (j) => void enqueued.push(j),
      lock: noLock,
      limiter: unlimited,
      now: () => NOW,
    });
    const result = await process({
      tenantId: w.tenantId,
      channelId: w.channelId,
      phoneNumberId: w.phoneNumberId,
      message: { id: "wamid.COP", from: w.waId, timestamp: 1, type: "text", text: "Hola" },
    });
    expect(result).toMatchObject({ action: "draft", queued: [] });
    expect(enqueued).toHaveLength(0);
  });
});

describe("negocio sin acceso (pendiente de aprobar o sin suscripcion vigente)", () => {
  async function block(w: World, how: "pending" | "trial_ended" | "canceled") {
    if (how === "pending") await dbs.owner.db.update(tenants).set({ status: "pending" }).where(eq(tenants.id, w.tenantId));
    else if (how === "trial_ended")
      await dbs.owner.db.update(subscriptions).set({ status: "trialing", trialEndsAt: new Date(Date.now() - 86_400_000) }).where(eq(subscriptions.tenantId, w.tenantId));
    else await dbs.owner.db.update(subscriptions).set({ status: "canceled" }).where(eq(subscriptions.tenantId, w.tenantId));
  }

  for (const how of ["pending", "trial_ended", "canceled"] as const) {
    it(`${how}: el mensaje SE GUARDA para la bandeja pero el asistente no responde ni gasta IA`, async () => {
      const { w, llm, enqueued, process, job } = await setup([{ text: "no deberia salir" }]);
      await block(w, how);
      const result = await process(job({ text: "Hola, quiero una cita" }));

      expect(result).toMatchObject({ status: "processed", action: "none", reason: "agent_disabled" });
      expect(llm.requests).toHaveLength(0);
      expect(enqueued).toHaveLength(0);
      const rows = await dbs.owner.db.select().from(messages).where(eq(messages.conversationId, w.conversationId));
      expect(rows.map((r) => [r.direction, r.body])).toEqual([["in", "Hola, quiero una cita"]]);
    });
  }

  it("al recuperar el acceso (el operador aprueba) el asistente vuelve a responder", async () => {
    const { w, llm, process, job } = await setup([{ text: "¡Hola!" }]);
    await block(w, "pending");
    await process(job({ text: "primero" }));
    expect(llm.requests).toHaveLength(0);

    await dbs.owner.db.update(tenants).set({ status: "active" }).where(eq(tenants.id, w.tenantId));
    const result = await process(job({ text: "segundo" }));
    expect(result).toMatchObject({ status: "processed", action: "send" });
    expect(llm.requests).toHaveLength(1);
  });
});
