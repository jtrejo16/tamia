import type {
  AgentConfig,
  Contact,
  Database,
  ProposedAction,
  Tenant,
} from "@empleado/db";
import type { Geocoder } from "./geocode";

/** Confirmacion pendiente de una accion que modifica datos (crear/cambiar/cancelar cita). */
export interface PendingAction {
  tool: string;
  /** Huella de los argumentos: solo se acepta la confirmacion de ESA misma accion. */
  key: string;
  /** Mensajes del cliente al proponerla. La confirmacion debe llegar en un turno posterior. */
  inboundCount: number;
  createdAt: string;
}

/** Estado estructurado de la tarea en curso; se guarda en conversations.task_state. */
export interface TaskState {
  pendingAction?: PendingAction;
  [key: string]: unknown;
}

export interface LocationAttachment {
  type: "location";
  name?: string;
  address?: string;
  latitude?: number;
  longitude?: number;
  mapsUrl?: string;
}
/** Foto de un producto del catalogo: el enviador la lee de la base y la sube al canal. */
export interface ImageAttachment {
  type: "image";
  imageId: string;
  caption?: string;
}
/** Mensaje de WhatsApp con el boton «Enviar ubicacion»: abre el mapa para que el cliente marque su punto. */
export interface LocationRequestAttachment {
  type: "interactive";
  kind: "location_request";
  text: string;
}
export type Attachment = LocationAttachment | ImageAttachment | LocationRequestAttachment;

/** Lo que hace falta para cobrar un pedido de la tienda con la cuenta de Mercado Pago del negocio. */
export interface PaymentLinkInput {
  orderId: string;
  number: number;
  items: Array<{ id: string; title: string; quantity: number; unitPriceCents: number }>;
  shippingCents: number;
  expiresAt: Date;
}
export type PaymentLinkResult = { ok: true; url: string; preferenceId: string } | { ok: false; error: "not_connected" | "provider_error" };
/** Crea ligas de pago (la implementa la bandeja con la cuenta de Mercado Pago conectada por el negocio). */
export interface PaymentLinks {
  create(tenantId: string, input: PaymentLinkInput): Promise<PaymentLinkResult>;
}

/** Todo lo que una herramienta necesita para actuar en nombre de UN cliente de UN negocio. */
export interface TurnContext {
  db: Database;
  tenantId: string;
  tenant: Tenant;
  config: AgentConfig;
  conversationId: string;
  contactId: string;
  contact: Contact;
  now: Date;
  /** Mensajes del cliente en la conversacion, incluido el actual. */
  inboundCount: number;
  taskState: TaskState;
  /**
   * "dry": las acciones se validan pero NO se escriben; quedan como propuestas para que
   * un humano las apruebe (copiloto y semi-automatico). "live": se ejecutan.
   */
  mode: "live" | "dry";
  /** Solo al ejecutar acciones ya aprobadas por una persona. */
  skipConfirmation?: boolean;
  /** Convierte la ubicacion que manda el cliente en direccion. Sin el, el asistente pide la direccion a mano. */
  geocoder?: Geocoder;
  /** Ligas de pago de la tienda. Sin esto, el cobro lo coordina el equipo. */
  payments?: PaymentLinks;
  // --- salidas del turno (las llenan las herramientas) ---
  proposedActions: ProposedAction[];
  attachments: Attachment[];
  usedMutation: boolean;
  escalated: boolean;
  escalationMessage?: string;
}

export type ToolResult = Record<string, unknown>;
