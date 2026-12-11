import { ensureConversation, recordOwnerMessage, runAgentTurn, type Geocoder, type PaymentLinks } from "@empleado/agent";
import { tenantAccess } from "@empleado/inbox";
import { parseReminderPayload, type InboundJobData, type OutboundJobData } from "@empleado/channels";
import type { Database } from "@empleado/db";
import type { LLMProvider } from "@empleado/llm";
import type { Logger } from "../config";
import type { Lock } from "../lock";
import { enqueueQueuedMessages } from "../outbox";
import { handleReminderReply } from "./reminders";
import type { RateLimiter } from "../ratelimit";

/** Tope por cliente: protege contra spam y contra una factura de IA descontrolada. */
export const MAX_MESSAGES_PER_HOUR = 30;

export interface InboundDeps {
  /** Conexion del rol de la APLICACION (RLS aplica). */
  db: Database;
  llm: LLMProvider;
  enqueueOutbound(job: OutboundJobData): Promise<void>;
  lock: Lock;
  limiter: RateLimiter;
  /** Palomitas azules; mejor esfuerzo, no bloquea el turno. */
  markRead?: (job: InboundJobData) => Promise<void>;
  /**
   * Pasa una nota de voz de WhatsApp a texto (baja el audio y lo transcribe). Sin esta dependencia el audio se guarda y
   * el asistente solo sabe que no pudo transcribirse. Devuelve null si no se puede (formato no soportado, sin audio...).
   */
  transcribeAudio?: (job: InboundJobData) => Promise<{ text: string; model: string; seconds: number | null; costUsd: number } | null>;
  /** Ubicacion → direccion de entrega (tienda en linea). */
  geocoder?: Geocoder;
  /** Ligas de pago de la tienda (Mercado Pago del negocio). */
  payments?: PaymentLinks;
  now?: () => Date;
  log?: Logger;
}

export type InboundResult =
  | { status: "processed"; action: "send" | "draft" | "none"; queued: string[]; escalated: boolean; reason?: string }
  | { status: "skipped"; reason: "rate_limited" };

export function createInboundProcessor(deps: InboundDeps) {
  const log = deps.log ?? (() => {});

  return async (job: InboundJobData): Promise<InboundResult> => {
    const { tenantId, channelId, message } = job;

    // Coexistencia: el dueño le escribio al cliente desde su celular. No cuenta contra el tope de mensajes ni gasta IA:
    // solo se guarda y el asistente se pausa en esa conversacion.
    if (job.fromOwner) {
      const ref = await ensureConversation(deps.db, { tenantId, channelId, phone: `+${message.from}` });
      return deps.lock.withLock(`conv:${ref.conversationId}`, async () => {
        const recorded = await recordOwnerMessage(deps.db, {
          tenantId,
          conversationId: ref.conversationId,
          externalMessageId: message.id,
          type: message.type,
          text: message.text,
          mediaUrl: message.mediaUrl ?? (message.mediaId ? `wa-media:${message.mediaId}` : undefined),
          at: new Date(message.timestamp * 1000),
        });
        log("inbound.owner_message", { tenantId, conversationId: ref.conversationId, recorded });
        return { status: "processed" as const, action: "none" as const, queued: [], escalated: false, reason: "owner_message" };
      });
    }

    const allowed = await deps.limiter.allow(
      `inbound:${tenantId}:${message.from}`,
      MAX_MESSAGES_PER_HOUR,
      3600,
    );
    if (!allowed) {
      log("inbound.rate_limited", { tenantId, from: message.from });
      return { status: "skipped", reason: "rate_limited" };
    }

    // WhatsApp identifica al cliente por su telefono; Messenger e Instagram, por el id que da la red.
    const social = job.channelType === "messenger" || job.channelType === "instagram";
    const ref = await ensureConversation(
      deps.db,
      social
        ? { tenantId, channelId, identity: { externalId: message.from }, profileName: job.contactName }
        : { tenantId, channelId, phone: `+${message.from}`, profileName: job.contactName },
    );

    // Las palomitas azules son de WhatsApp.
    if (deps.markRead && !social) void deps.markRead(job).catch(() => {});

    // Un mensaje a la vez por conversacion: si el cliente manda tres seguidos, el agente
    // contesta en orden y ve lo que ya respondio.
    return deps.lock.withLock(`conv:${ref.conversationId}`, async () => {
      // Botones de un recordatorio de cita: "Confirmo" se resuelve sin IA; "Reagendar" va al agente.
      let text = message.text;
      const reminderReply = !social && message.type === "interactive" ? parseReminderPayload(message.replyPayload) : null;
      if (reminderReply) {
        const outcome = await handleReminderReply(
          { db: deps.db, enqueueOutbound: deps.enqueueOutbound, now: deps.now, log: deps.log },
          { tenantId, ref, message, reply: reminderReply },
        );
        if (outcome.handled) {
          log("inbound.reminder_reply", { tenantId, action: reminderReply.action, queued: outcome.queued.length });
          return {
            status: "processed" as const,
            action: (outcome.queued.length > 0 ? "send" : "none") as "send" | "none",
            queued: outcome.queued,
            escalated: false,
          };
        }
        text = outcome.text;
      }

      // Negocio sin acceso (pendiente de aprobacion o sin suscripcion vigente): se guarda el mensaje
      // para que se vea en la bandeja, pero el asistente no responde.
      const access = await tenantAccess(deps.db, tenantId);

      // Notas de voz (solo WhatsApp): se pasan a texto antes del turno para que el asistente las conteste como un mensaje.
      // Si falla, el audio queda guardado y el asistente pide al cliente que lo escriba. No se gasta con un negocio sin acceso.
      let transcript: string | undefined;
      let transcription: { model: string; seconds: number | null; costUsdMicros: number } | undefined;
      if (!social && message.type === "audio" && deps.transcribeAudio && access.allowed) {
        try {
          const t = await deps.transcribeAudio(job);
          if (t?.text) {
            transcript = t.text;
            transcription = { model: t.model, seconds: t.seconds, costUsdMicros: Math.round(t.costUsd * 1_000_000) };
            log("inbound.transcribed", { tenantId, seconds: t.seconds, chars: t.text.length, costUsd: t.costUsd });
          } else {
            log("inbound.transcription_empty", { tenantId });
          }
        } catch (e) {
          log("inbound.transcription_failed", { tenantId, error: e instanceof Error ? e.message : String(e) });
        }
      }

      const result = await runAgentTurn({
        agentDisabledReason: access.allowed ? undefined : access.reason,
        db: deps.db,
        llm: deps.llm,
        tenantId,
        conversationId: ref.conversationId,
        text,
        type: message.type,
        ...(transcript ? { transcript, transcription } : {}),
        mediaUrl: message.mediaUrl ?? (message.mediaId ? `wa-media:${message.mediaId}` : undefined),
        externalMessageId: message.id,
        now: deps.now?.(),
        geocoder: deps.geocoder,
        payments: deps.payments,
      });

      const queued =
        result.action === "send"
          ? await enqueueQueuedMessages(deps.db, tenantId, ref.conversationId, deps.enqueueOutbound)
          : [];

      log("inbound.processed", {
        tenantId,
        conversationId: ref.conversationId,
        action: result.action,
        reason: result.reason,
        escalated: result.escalated,
        failure: result.failure,
        llmCalls: result.usage.calls,
        costUsd: result.usage.costUsd,
      });
      return {
        status: "processed" as const,
        action: result.action,
        queued,
        escalated: result.escalated,
        reason: result.reason,
      };
    });
  };
}
