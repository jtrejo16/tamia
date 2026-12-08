/** Tipo de mensaje tal como se guarda en la tabla messages. */
export type StoredMessageType = "text" | "audio" | "image" | "document" | "location" | "interactive";

/** Mensaje entrante ya normalizado (independiente del formato crudo de Meta). */
export interface InboundMessage {
  /** wamid: id unico del mensaje en WhatsApp. Base de la idempotencia. */
  id: string;
  /** wa_id del cliente: solo digitos, sin "+". */
  from: string;
  /** Segundos desde epoch. */
  timestamp: number;
  type: StoredMessageType;
  /** Texto que "lee" el agente: cuerpo, leyenda o descripcion. Puede ser vacio (audio). */
  text: string;
  mediaId?: string;
  /** Messenger/Instagram entregan el enlace del archivo directamente (WhatsApp usa mediaId). */
  mediaUrl?: string;
  mimeType?: string;
  /** id del boton o de la fila de lista que toco el cliente. */
  replyPayload?: string;
  location?: { latitude: number; longitude: number; name?: string; address?: string };
}

export type DeliveryStatus = "sent" | "delivered" | "read" | "failed";

export interface StatusEvent {
  /** wamid del mensaje saliente al que se refiere. */
  id: string;
  status: DeliveryStatus;
  recipientId?: string;
  timestamp: number;
  errorCode?: number;
  errorTitle?: string;
  errorMessage?: string;
  /**
   * Como cobra Meta este mensaje (viene en los avisos "sent"/"delivered"): `billable` = se cobra, `category` =
   * marketing | utility | authentication | service | ... (el monto sale de la tabla de tarifas de Meta).
   */
  pricing?: { billable: boolean; category: string; type?: string };
}

export interface ParsedWebhook {
  messages: Array<{ phoneNumberId: string; contactName?: string; message: InboundMessage }>;
  statuses: Array<{ phoneNumberId: string; status: StatusEvent }>;
  /**
   * Mensajes que el DUEÑO escribio desde la app WhatsApp Business del celular (coexistencia, campo `smb_message_echoes`).
   * `message.from` es el cliente al que se le escribio, no el negocio.
   */
  ownerEchoes: Array<{ phoneNumberId: string; message: InboundMessage }>;
  /** Eventos que no requieren accion (reacciones, tipos no soportados, otros campos). */
  ignored: number;
}

// ----- datos que viajan por las colas (JSON puro) -----

export interface InboundJobData {
  tenantId: string;
  channelId: string;
  /** Sin valor = whatsapp (trabajos encolados antes de existir los demas canales). */
  channelType?: "whatsapp" | "messenger" | "instagram";
  /** phone_number_id (WhatsApp), id de la pagina (Messenger) o de la cuenta (Instagram). */
  phoneNumberId: string;
  contactName?: string;
  /**
   * El mensaje lo escribio el dueño desde su celular (coexistencia): se guarda como mensaje de una persona y
   * el asistente se pausa en esa conversacion. `message.from` sigue siendo el cliente.
   */
  fromOwner?: boolean;
  message: InboundMessage;
}

export interface StatusJobData {
  tenantId: string;
  channelId: string;
  status: StatusEvent;
}

export interface OutboundJobData {
  tenantId: string;
  messageId: string;
}
