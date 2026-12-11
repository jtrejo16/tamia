import { createGeocoder } from "@empleado/agent";
import { SocialClient, WhatsAppClient } from "@empleado/channels";
import { createDb, tenants, withTenant, type DbHandle } from "@empleado/db";
import { eq } from "drizzle-orm";
import { MercadoPagoClient, createStorePaymentLinks, emailDepsFromEnv, loadModelSettingsRaw, reconcileSubscriptions, syncAppointmentsToGoogle } from "@empleado/inbox";
import {
  GroqTranscriber,
  ManagedLLM,
  OpenRouterTranscriber,
  audioFormatFromMime,
  dataCollectionFor,
} from "@empleado/llm";
import type { Redis } from "ioredis";
import { loadChannelAccess } from "./channel-access";
import { consoleLogger, type Logger, type WorkerConfig } from "./config";
import { RedisLock } from "./lock";
import { sweepStaleMessages } from "./outbox";
import { createInboundProcessor } from "./processors/inbound";
import { createOutboundProcessor, type Sender } from "./processors/outbound";
import { createNotificationScanner } from "./processors/notifications";
import { createOrderScanner } from "./processors/orders";
import { createStoreOrderScanner, createStorePaymentChecker, createStoreReminderScanner } from "./processors/store-orders";
import { createReminderScanner } from "./processors/reminders";
import { createReviewScanner } from "./processors/reviews";
import { createStatusProcessor } from "./processors/status";
import { createTemplateSync } from "./processors/template-sync";
import { RedisRateLimiter } from "./ratelimit";
import { HEARTBEAT_INTERVAL_MS, publishChange, workerBeat } from "@empleado/queue";
import { createConnection, createEnqueuers, createQueues, type Enqueuers, type Queues } from "./queues";
import { startWorkers, type RunningWorkers } from "./workers";

export interface WorkerSystem {
  db: DbHandle;
  redis: Redis;
  queues: Queues;
  enqueue: Enqueuers;
  llm: ManagedLLM;
  log: Logger;
  workers?: RunningWorkers;
  close(): Promise<void>;
}

/** Arma las conexiones y las colas (el webhook las usa solo para encolar). */
export function createSystem(config: WorkerConfig, log: Logger = consoleLogger): WorkerSystem {
  const db = createDb(config.databaseAppUrl, { max: 10 });
  const redis = createConnection(config.redisUrl);
  const queues = createQueues(redis, config.queuePrefix);
  const enqueue = createEnqueuers(queues);
  // La IA obedece los modelos que el operador elige en su panel (modo, cadena gratuita, modelo de cada plan); sin ajustes
  // guardados usa LLM_MODE y los modelos de fabrica.
  const llm = new ManagedLLM({
    apiKey: config.openRouterApiKey,
    envMode: config.llmMode,
    loadSettings: () => loadModelSettingsRaw(db.db),
    appName: "Jovia",
  });
  const system: WorkerSystem = {
    db,
    redis,
    queues,
    enqueue,
    llm,
    log,
    close: async () => {
      await system.workers?.close();
      await queues.close();
      await db.close();
      redis.disconnect();
    },
  };
  return system;
}

/** Arranca los trabajadores y el barrido de recuperacion de envios. */
export function startSystem(config: WorkerConfig, system: WorkerSystem): () => void {
  const { db, redis, enqueue, llm, log } = system;
  const lock = new RedisLock(redis, config.queuePrefix);
  const limiter = new RedisRateLimiter(redis, config.queuePrefix);

  const makeSender = (access: { accessToken: string; phoneNumberId: string; channelType: string }): Sender =>
    access.channelType === "messenger" || access.channelType === "instagram"
      ? new SocialClient({
          accessToken: access.accessToken,
          accountId: access.phoneNumberId,
          channelType: access.channelType,
          apiVersion: config.graphApiVersion,
          baseUrl: config.graphBaseUrl,
        })
      : new WhatsAppClient({
          accessToken: access.accessToken,
          phoneNumberId: access.phoneNumberId,
          apiVersion: config.graphApiVersion,
          baseUrl: config.graphBaseUrl,
        });

  // Notas de voz. Dos servicios de voz a texto: Groq (cupo gratuito, con GROQ_API_KEY) y OpenRouter (de pago: exige al menos
  // 0.50 USD de saldo; en modo gratuito solo se usa si se indica TRANSCRIPTION_MODEL). TRANSCRIPTION_MODEL=off lo apaga todo.
  // Negocios de salud: solo OpenRouter con "no retener datos"; Groq no ofrece esa garantia, asi que con ellos no se usa.
  const transcriptionOff = config.transcriptionModel?.toLowerCase() === "off";
  const makeOpenRouter = (dataCollection: "allow" | "deny") =>
    new OpenRouterTranscriber({
      apiKey: config.openRouterApiKey,
      model: config.transcriptionModel,
      appName: "Jovia (notas de voz)",
      dataCollection,
    });
  const groq = !transcriptionOff && config.groqApiKey ? new GroqTranscriber({ apiKey: config.groqApiKey }) : null;
  const openRouter = transcriptionOff ? null : { allow: makeOpenRouter("allow"), deny: makeOpenRouter("deny") };
  // El modo de IA puede cambiar desde el panel del operador: se consulta en cada nota de voz.
  const openRouterAllowed = async () => Boolean(openRouter) && (Boolean(config.transcriptionModel) || (await llm.mode()) === "paid");

  // App de Mercado Pago de Jovia: cada negocio conecta SU cuenta y el asistente cobra con ligas de esa cuenta.
  const mpClientId = process.env.MERCADOPAGO_CLIENT_ID?.trim();
  const mpClientSecret = process.env.MERCADOPAGO_CLIENT_SECRET?.trim();
  const mpStore = mpClientId && mpClientSecret ? { clientId: mpClientId, clientSecret: mpClientSecret, key: config.encryptionKey } : null;
  const inbound = createInboundProcessor({
    db: db.db,
    llm,
    geocoder: createGeocoder({ googleApiKey: config.googleMapsApiKey }),
    payments: mpStore ? createStorePaymentLinks(db.db, mpStore) : undefined,
    enqueueOutbound: enqueue.outbound,
    lock,
    limiter,
    log,
    transcribeAudio: transcriptionOff
      ? undefined
      : async (job) => {
          const { message } = job;
          if (!message.mediaId || !audioFormatFromMime(message.mimeType)) return null; // sin archivo o formato no soportado (AMR...)
          const access = await loadChannelAccess(db.db, config.encryptionKey, job.tenantId, job.channelId);
          if (!access?.accessToken) return null;
          const media = await new WhatsAppClient({
            accessToken: access.accessToken,
            phoneNumberId: access.phoneNumberId,
            apiVersion: config.graphApiVersion,
            baseUrl: config.graphBaseUrl,
          }).downloadMedia(message.mediaId, { maxBytes: 8 * 1024 * 1024 });
          const format = audioFormatFromMime(media.mimeType) ?? audioFormatFromMime(message.mimeType);
          if (!format) return null;
          // Negocios de salud: solo proveedores que no retienen el audio (igual que con los mensajes de texto).
          const [tenant] = await withTenant(db.db, { tenantId: job.tenantId }, (tx) =>
            tx.select({ vertical: tenants.vertical }).from(tenants).where(eq(tenants.id, job.tenantId)),
          );
          const sensitive = dataCollectionFor(tenant?.vertical ?? "otro") === "deny";
          const viaOpenRouter = await openRouterAllowed();
          const transcriber = sensitive ? (viaOpenRouter ? openRouter!.deny : null) : (groq ?? (viaOpenRouter ? openRouter!.allow : null));
          return transcriber ? transcriber.transcribe({ audio: media.data, format }) : null;
        },
    markRead: async (job) => {
      const access = await loadChannelAccess(db.db, config.encryptionKey, job.tenantId, job.channelId);
      if (!access?.accessToken) return;
      await new WhatsAppClient({
        accessToken: access.accessToken,
        phoneNumberId: access.phoneNumberId,
        apiVersion: config.graphApiVersion,
        baseUrl: config.graphBaseUrl,
      }).markRead(job.message.id);
    },
  });
  const outbound = createOutboundProcessor({ db: db.db, key: config.encryptionKey, makeSender, lock, log });
  const status = createStatusProcessor({ db: db.db, log });
  const notify = () => void publishChange(redis, config.queuePrefix).catch(() => {});

  system.workers = startWorkers({
    connection: redis,
    prefix: config.queuePrefix,
    log,
    // Al terminar cada trabajo se avisa a los paneles abiertos para que se actualicen al instante.
    handlers: {
      inbound: (d) => inbound(d).finally(notify),
      outbound: (d, a) => outbound(d, a).finally(notify),
      status: (d) => status(d).finally(notify),
    },
  });

  const sweep = setInterval(() => {
    sweepStaleMessages(db.db, enqueue.outbound)
      .then((n) => n > 0 && log("sweeper.requeued", { count: n }))
      .catch((e) => log("sweeper.error", { error: e instanceof Error ? e.message : String(e) }));
  }, 30_000);

  // Recordatorios de cita (24 h y 2 h antes): se revisa cada minuto.
  const scanReminders = createReminderScanner({ db: db.db, enqueueOutbound: enqueue.outbound, log });
  let scanning = false;
  const reminders = setInterval(() => {
    if (scanning) return; // no encimar revisiones si una tarda
    scanning = true;
    scanReminders()
      .then((r) => {
        if (r.sent + r.errors > 0) {
          log("reminders.scan", r);
          notify();
        }
      })
      .catch((e) => log("reminders.scan_error", { error: e instanceof Error ? e.message : String(e) }))
      .finally(() => {
        scanning = false;
      });
  }, 60_000);

  // Avisos al equipo (alguien pide una persona) y solicitudes de resena tras la cita: se revisan cada minuto.
  const email = emailDepsFromEnv(process.env);
  const scanNotifications = createNotificationScanner({
    db: db.db,
    key: config.encryptionKey,
    makeSender,
    email,
    baseUrl: process.env.PUBLIC_BASE_URL?.trim() || null,
    log,
  });
  const scanReviews = createReviewScanner({ db: db.db, enqueueOutbound: enqueue.outbound, log });
  const scanOrders = createOrderScanner({ db: db.db, email, baseUrl: process.env.PUBLIC_BASE_URL?.trim() || null, log });
  const scanStoreOrders = createStoreOrderScanner({ db: db.db, email, baseUrl: process.env.PUBLIC_BASE_URL?.trim() || null, log });
  const checkStorePayments = mpStore ? createStorePaymentChecker({ db: db.db, mp: mpStore, enqueueOutbound: enqueue.outbound, log }) : null;
  const scanStoreReminders = createStoreReminderScanner({ db: db.db, enqueueOutbound: enqueue.outbound, log });
  let extrasTick = 0;
  let scanningExtras = false;
  const extras = setInterval(() => {
    if (scanningExtras) return;
    scanningExtras = true;
    Promise.all([
      scanNotifications().then((r) => r.sent + r.errors > 0 && log("notifications.scan", r)),
      scanOrders().then((r) => r.sent + r.errors > 0 && log("orders.scan", r)),
      scanStoreOrders().then((r) => r.sent + r.errors > 0 && log("store_orders.scan", r)),
      scanStoreReminders().then((r) => r.sent + r.errors > 0 && log("store_orders.reminders", r)),
      // Cada 3 minutos: pregunta a Mercado Pago por los pagos que siguen pendientes (por si el aviso no llego).
      (checkStorePayments && extrasTick++ % 3 === 0
        ? checkStorePayments().then((r) => {
            if (r.changed + r.errors > 0) {
              log("store_orders.payment_check", r);
              notify();
            }
          })
        : Promise.resolve()),
      scanReviews().then((r) => {
        if (r.sent + r.errors > 0) {
          log("reviews.scan", r);
          notify();
        }
      }),
    ])
      .catch((e) => log("extras.scan_error", { error: e instanceof Error ? e.message : String(e) }))
      .finally(() => {
        scanningExtras = false;
      });
  }, 60_000);

  // Estado de las plantillas en Meta: al arrancar y cada 10 minutos.
  const syncTemplatesNow = createTemplateSync({
    db: db.db,
    log,
    graph: { key: config.encryptionKey, apiVersion: config.graphApiVersion, baseUrl: config.graphBaseUrl },
  });
  const runSync = () => syncTemplatesNow().catch((e) => log("templates.sync_error", { error: e instanceof Error ? e.message : String(e) }));
  void runSync();
  const templateSync = setInterval(runSync, 10 * 60_000);

  // Conciliacion de suscripciones: red de seguridad si se pierde un aviso (webhook) de Mercado Pago.
  // Solo si hay clave de Mercado Pago. Cada suscripcion se revisa como maximo cada hora; la vuelta es cada 15 min.
  const mpToken = process.env.MERCADOPAGO_ACCESS_TOKEN?.trim();
  let reconciling = false;
  const reconcile = () => {
    if (!mpToken || reconciling) return;
    reconciling = true;
    reconcileSubscriptions(db.db, new MercadoPagoClient({ accessToken: mpToken, baseUrl: process.env.MERCADOPAGO_BASE_URL || undefined }), { log })
      .then((r) => {
        if (r.checked + r.errors > 0) log("billing.reconcile", { ...r });
        if (r.changed > 0) notify();
      })
      .catch((e) => log("billing.reconcile_error", { error: e instanceof Error ? e.message : String(e) }))
      .finally(() => {
        reconciling = false;
      });
  };
  const reconcileStart = setTimeout(reconcile, 30_000);
  const reconcileTimer = setInterval(reconcile, 15 * 60_000);

  // Google Calendar: refleja las citas confirmadas / movidas / canceladas en el calendario de cada negocio que lo
  // conecto. Cada minuto; solo si el servidor tiene las credenciales de Google.
  const gClientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const gClientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  let calendarSyncing = false;
  const calendarSync = () => {
    if (!gClientId || !gClientSecret || calendarSyncing) return;
    calendarSyncing = true;
    syncAppointmentsToGoogle(db.db, { clientId: gClientId, clientSecret: gClientSecret, key: config.encryptionKey }, { log })
      .then((r) => {
        if (r.checked + r.errors > 0) log("calendar.sync", { ...r });
        if (r.created + r.updated + r.deleted > 0) notify();
      })
      .catch((e) => log("calendar.sync_failed", { error: e instanceof Error ? e.message : String(e) }))
      .finally(() => {
        calendarSyncing = false;
      });
  };
  const calendarTimer = setInterval(calendarSync, 60_000);

  // Latido: el panel avisa a las personas si el worker deja de dar senales de vida.
  const beat = () => workerBeat(redis, config.queuePrefix).catch(() => {});
  void beat();
  const heartbeat = setInterval(beat, HEARTBEAT_INTERVAL_MS);

  return () => {
    clearInterval(sweep);
    clearInterval(heartbeat);
    clearInterval(reminders);
    clearInterval(extras);
    clearInterval(templateSync);
    clearTimeout(reconcileStart);
    clearInterval(reconcileTimer);
    clearInterval(calendarTimer);
  };
}
