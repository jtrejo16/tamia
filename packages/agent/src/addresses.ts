import { contactAddresses, messages, withTenant, type Tx } from "@empleado/db";
import { and, desc, eq, gte, ne } from "drizzle-orm";
import { z } from "zod";
import { defineModuleTool } from "./modules";
import { confirmationGate } from "./tools";
import type { ToolResult, TurnContext } from "./types";

/**
 * Direccion de entrega del cliente. Flujo: el cliente manda su ubicacion por WhatsApp → se convierte en direccion
 * (geocodificacion) → el asistente confirma lo que falta (numero exterior, interior, referencias) → se guarda en el
 * cliente. En la siguiente compra el asistente solo pregunta si es la misma o si cambio.
 */

/** Direcciones guardadas por cliente: con mas, se borra la que lleva mas tiempo sin usarse. */
export const MAX_ADDRESSES = 5;
/** Una ubicacion vieja ya no se usa sola (el cliente pudo moverse): se pide de nuevo. */
const LOCATION_MAX_AGE_MS = 24 * 3600_000;

export interface SharedLocation {
  latitude: number;
  longitude: number;
  /** Nombre del lugar y direccion, si el cliente eligio un lugar en el mapa (WhatsApp los manda). */
  name?: string;
  address?: string;
  at: Date;
}

/**
 * Lee la ubicacion del texto con que se guardo el mensaje entrante: "Ubicación compartida · Lugar · Dirección · (lat, lng)".
 * Exportada para probarla.
 */
export function parseLocationBody(body: string | null | undefined): Omit<SharedLocation, "at"> | null {
  if (!body) return null;
  const m = /\((-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)\)\s*$/.exec(body);
  if (!m) return null;
  const latitude = Number(m[1]);
  const longitude = Number(m[2]);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  const parts = body
    .slice(0, m.index)
    .split(" · ")
    .map((s) => s.trim())
    .filter((s) => s && s !== "Ubicación compartida");
  return { latitude, longitude, ...(parts[0] ? { name: parts[0] } : {}), ...(parts[1] ? { address: parts[1] } : {}) };
}

/** La ultima ubicacion que mando el cliente en esta conversacion (de las ultimas 24 horas). */
async function latestLocation(tx: Tx, ctx: TurnContext): Promise<SharedLocation | null> {
  const [row] = await tx
    .select({ body: messages.body, createdAt: messages.createdAt })
    .from(messages)
    .where(and(eq(messages.conversationId, ctx.conversationId), eq(messages.direction, "in"), eq(messages.type, "location"), gte(messages.createdAt, new Date(ctx.now.getTime() - LOCATION_MAX_AGE_MS))))
    .orderBy(desc(messages.createdAt))
    .limit(1);
  const parsed = parseLocationBody(row?.body);
  return parsed && row ? { ...parsed, at: row.createdAt } : null;
}

type AddressRow = typeof contactAddresses.$inferSelect;

export function formatAddress(a: Pick<AddressRow, "street" | "extNumber" | "intNumber" | "neighborhood" | "city" | "state" | "postalCode" | "references">): string {
  // "60" → "Calle 60" (comun en Yucatan y otras ciudades con calles numeradas).
  const street = /^\d+[A-Za-z]?$/.test(a.street.trim()) ? `Calle ${a.street.trim()}` : a.street;
  const line = [
    `${street} ${a.extNumber}${a.intNumber ? ` int. ${a.intNumber}` : ""}`,
    a.neighborhood ? `col. ${a.neighborhood}` : null,
    a.city,
    a.state,
    a.postalCode ? `C.P. ${a.postalCode}` : null,
  ]
    .filter(Boolean)
    .join(", ");
  return a.references ? `${line}. Referencias: ${a.references}` : line;
}

/** "sin referencias", "ninguna", "no", "N/A"... = nada. */
const emptyish = (v: string | undefined): string | null => {
  const t = v?.trim() ?? "";
  return !t || /^(sin\s+\w+|ningun[oa]?|no|n\/?a|-+|\.)$/i.test(t) ? null : t;
};
const norm = (s: string | null | undefined) => (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");

// ------------------------------------------------------------------------------------- herramientas

const direccionDeEnvio = defineModuleTool({
  name: "direccion_de_envio",
  description:
    "Consulta las direcciones de entrega que el cliente ya tiene guardadas y, si acaba de mandar su ubicación por WhatsApp, la dirección que corresponde a esa ubicación. Úsala cuando el cliente vaya a comprar y haya que saber a dónde se envía, o cuando mande su ubicación.",
  mutating: false,
  schema: z.object({}),
  async execute(_args, ctx): Promise<ToolResult> {
    const { saved, location } = await withTenant(ctx.db, { tenantId: ctx.tenantId }, async (tx) => ({
      saved: await tx.select().from(contactAddresses).where(eq(contactAddresses.contactId, ctx.contactId)).orderBy(desc(contactAddresses.isDefault), desc(contactAddresses.lastUsedAt), desc(contactAddresses.updatedAt)),
      location: await latestLocation(tx, ctx),
    }));

    const guardadas = saved.map((a) => ({ direccion_id: a.id, ...(a.label ? { etiqueta: a.label } : {}), direccion: formatAddress(a), predeterminada: a.isDefault }));
    // La ubicacion solo cuenta si llego despues de la ultima direccion guardada (si no, ya se uso).
    const newest = saved.reduce<number>((t, a) => Math.max(t, a.updatedAt.getTime()), 0);
    let ubicacion: ToolResult | null = null;
    if (location && location.at.getTime() > newest) {
      const geo = ctx.geocoder ? await ctx.geocoder(location.latitude, location.longitude) : null;
      const sugerida = {
        calle: geo?.street,
        numero_exterior: geo?.extNumber,
        colonia: geo?.neighborhood,
        ciudad: geo?.city,
        estado: geo?.state,
        codigo_postal: geo?.postalCode,
      };
      const faltan = [
        !sugerida.calle && "calle",
        "numero_exterior",
        "numero_interior (si tiene)",
        !sugerida.colonia && "colonia",
        !sugerida.ciudad && "ciudad",
        !sugerida.codigo_postal && "codigo_postal",
        "referencias (entre qué calles, color de la casa)",
      ].filter((x): x is string => Boolean(x));
      ubicacion = {
        ...(location.name ? { lugar: location.name } : {}),
        ...(location.address ? { direccion_del_mapa: location.address } : {}),
        ...(geo ? { direccion_sugerida: Object.fromEntries(Object.entries(sugerida).filter(([, v]) => v)) } : { nota: "No se pudo convertir la ubicación en dirección: pide calle, número y colonia." }),
        pedir_o_confirmar: faltan,
      };
    }

    if (!ubicacion && guardadas.length === 0) {
      return {
        direcciones_guardadas: [],
        instruccion: "El cliente no tiene direcciones guardadas. Usa pedir_ubicacion (le llega un botón que abre el mapa) y dile que también puede escribir calle, número, colonia, ciudad y código postal.",
      };
    }
    return {
      direcciones_guardadas: guardadas,
      ...(ubicacion ? { ubicacion_recibida: ubicacion } : {}),
      instruccion: ubicacion
        ? "Arma la dirección con la ubicación recibida. El número exterior de un mapa puede estar mal: confírmalo siempre y pregunta lo que falte, una o dos cosas a la vez. Luego usa guardar_direccion con usar_ubicacion=true."
        : "Pregúntale si se lo envían a su dirección predeterminada (dísela) o a otra. Si es la misma, usa elegir_direccion; si cambió, pide la nueva o su ubicación.",
    };
  },
});

const guardarDireccion = defineModuleTool({
  name: "guardar_direccion",
  description:
    "Guarda la dirección de entrega del cliente para esta y sus próximas compras (queda como predeterminada). Llámala primero SIN confirmado para obtener el resumen, léeselo al cliente y, cuando diga que sí, llámala otra vez con los mismos datos y confirmado=true.",
  mutating: false,
  schema: z.object({
    calle: z.string().trim().min(2).max(120),
    numero_exterior: z.string().trim().min(1).max(20).describe("Número exterior; 'S/N' si no tiene"),
    numero_interior: z.string().trim().max(20).optional().describe("Departamento, interior, local"),
    colonia: z.string().trim().min(2).max(120),
    ciudad: z.string().trim().min(2).max(80).describe("Ciudad o municipio"),
    estado: z.string().trim().max(60).optional(),
    codigo_postal: z.string().trim().regex(/^\d{5}$/, "5 dígitos").optional(),
    referencias: z.string().trim().max(200).optional().describe("Entre qué calles, color de la casa, etc."),
    etiqueta: z.string().trim().max(30).optional().describe("Casa, Oficina..."),
    usar_ubicacion: z.boolean().default(false).describe("true si la dirección salió de la ubicación que mandó el cliente (se guardan sus coordenadas)"),
    direccion_id: z.string().uuid().optional().describe("Para corregir una dirección ya guardada"),
    confirmado: z.boolean().default(false),
  }),
  async execute(args, ctx): Promise<ToolResult> {
    const row = {
      street: args.calle,
      extNumber: args.numero_exterior,
      intNumber: emptyish(args.numero_interior),
      neighborhood: args.colonia,
      city: args.ciudad,
      state: args.estado || null,
      postalCode: args.codigo_postal || null,
      references: emptyish(args.referencias),
      label: args.etiqueta || null,
    };
    const summary = `Dirección de entrega: ${formatAddress(row)}.`;
    // La confirmacion se liga a lo que identifica la direccion: si el modelo agrega una referencia o el estado al confirmar,
    // no se le vuelve a preguntar al cliente lo mismo.
    const keyArgs = {
      calle: norm(row.street),
      numero: norm(row.extNumber),
      interior: norm(row.intNumber),
      colonia: norm(row.neighborhood),
      ciudad: norm(row.city),
      cp: norm(row.postalCode),
      id: args.direccion_id ?? "",
    };
    const gate = confirmationGate(ctx, "guardar_direccion", keyArgs, args.confirmado, summary);
    if (gate) return gate;

    const saved = await withTenant(ctx.db, { tenantId: ctx.tenantId }, async (tx) => {
      const location = args.usar_ubicacion ? await latestLocation(tx, ctx) : null;
      const coords = location ? { latitude: location.latitude, longitude: location.longitude } : {};
      const mine = await tx.select().from(contactAddresses).where(eq(contactAddresses.contactId, ctx.contactId));
      // La misma direccion (calle, numero e interior) se actualiza en vez de duplicarse.
      const same = args.direccion_id
        ? mine.find((a) => a.id === args.direccion_id)
        : mine.find((a) => norm(a.street) === norm(row.street) && norm(a.extNumber) === norm(row.extNumber) && norm(a.intNumber) === norm(row.intNumber));
      if (args.direccion_id && !same) return null;

      await tx.update(contactAddresses).set({ isDefault: false, updatedAt: ctx.now }).where(and(eq(contactAddresses.contactId, ctx.contactId), eq(contactAddresses.isDefault, true)));
      let id: string;
      if (same) {
        await tx.update(contactAddresses).set({ ...row, ...coords, isDefault: true, lastUsedAt: ctx.now, updatedAt: ctx.now }).where(eq(contactAddresses.id, same.id));
        id = same.id;
      } else {
        if (mine.length >= MAX_ADDRESSES) {
          const oldest = [...mine].sort((a, b) => (a.lastUsedAt ?? a.updatedAt).getTime() - (b.lastUsedAt ?? b.updatedAt).getTime())[0]!;
          await tx.delete(contactAddresses).where(eq(contactAddresses.id, oldest.id));
        }
        const [created] = await tx
          .insert(contactAddresses)
          .values({ tenantId: ctx.tenantId, contactId: ctx.contactId, ...row, ...coords, isDefault: true, lastUsedAt: ctx.now, createdAt: ctx.now, updatedAt: ctx.now })
          .returning({ id: contactAddresses.id });
        id = created!.id;
      }
      return id;
    });
    if (!saved) return { error: "direccion_no_encontrada", instruccion: "Esa dirección no es de este cliente. Consulta con direccion_de_envio." };
    delete ctx.taskState.pendingAction;
    return { ok: true, direccion_id: saved, direccion: formatAddress(row), confirmacion: "Dirección guardada; en sus próximas compras solo pregúntale si es la misma." };
  },
});

const elegirDireccion = defineModuleTool({
  name: "elegir_direccion",
  description: "Marca una dirección ya guardada como la de esta compra (cuando el cliente confirma que es la misma de antes).",
  mutating: false,
  schema: z.object({ direccion_id: z.string().uuid().describe("El direccion_id que devolvió direccion_de_envio") }),
  async execute(args, ctx): Promise<ToolResult> {
    const chosen = await withTenant(ctx.db, { tenantId: ctx.tenantId }, async (tx) => {
      const [a] = await tx.select().from(contactAddresses).where(and(eq(contactAddresses.id, args.direccion_id), eq(contactAddresses.contactId, ctx.contactId)));
      if (!a) return null;
      await tx.update(contactAddresses).set({ isDefault: false, updatedAt: ctx.now }).where(and(eq(contactAddresses.contactId, ctx.contactId), ne(contactAddresses.id, a.id), eq(contactAddresses.isDefault, true)));
      await tx.update(contactAddresses).set({ isDefault: true, lastUsedAt: ctx.now }).where(eq(contactAddresses.id, a.id));
      return a;
    });
    if (!chosen) return { error: "direccion_no_encontrada", instruccion: "Esa dirección no es de este cliente. Consulta con direccion_de_envio." };
    return { ok: true, direccion_id: chosen.id, direccion: formatAddress(chosen) };
  },
});

export const LOCATION_REQUEST_TEXT = "Toca «Enviar ubicación» y marca en el mapa el punto exacto de entrega 📍";

const pedirUbicacion = defineModuleTool({
  name: "pedir_ubicacion",
  description:
    "Le manda al cliente un mensaje con el botón «Enviar ubicación»: al tocarlo se abre el mapa y marca el punto exacto de entrega. Úsala cuando no tenga dirección guardada, cuando cambie de dirección o cuando la escriba a mano (para tener el punto exacto). Llega justo después de tu respuesta.",
  mutating: false,
  schema: z.object({}),
  async execute(_args, ctx): Promise<ToolResult> {
    if (ctx.attachments.some((a) => a.type === "interactive" && a.kind === "location_request")) return { ok: true, nota: "El botón ya va en este mensaje." };
    ctx.attachments.push({ type: "interactive", kind: "location_request", text: LOCATION_REQUEST_TEXT });
    return {
      ok: true,
      instruccion: `Justo después de tu respuesta le llega un mensaje con el botón y este texto: «${LOCATION_REQUEST_TEXT}». No lo repitas: en tu respuesta basta una frase como «te mando el botón para marcar tu ubicación» y lo demás que necesites preguntar. Cuando mande la ubicación, consulta direccion_de_envio.`,
    };
  },
});

export const ADDRESS_TOOLS = [direccionDeEnvio, guardarDireccion, elegirDireccion, pedirUbicacion];
