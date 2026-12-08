import { auditLog, channels, withTenant, type Database } from "@empleado/db";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { connectChannel, type ChannelError } from "./channel";
import type { TemplateGraphDeps } from "./templates";
import { can, fail, type Failure, type PanelContext, type Success } from "./types";

/**
 * Conexion de WhatsApp con el "registro integrado" de Meta (Embedded Signup), incluida la COEXISTENCIA:
 * el dueño escanea un QR con su app WhatsApp Business y el mismo numero sigue funcionando en su celular
 * mientras Jovia contesta por la API. El navegador entrega el codigo de autorizacion y los identificadores
 * que Meta le da; aqui se canjea el codigo por la clave del negocio y se conecta igual que la conexion manual
 * (se comprueba con Meta, se suscribe la cuenta y la clave se guarda cifrada). Nunca se pide ni se muestra una clave.
 */
export interface EmbeddedSignupDeps extends TemplateGraphDeps {
  appId: string;
  /** App Secret de la app de Meta: solo viaja del servidor a Meta. */
  appSecret: string;
}

const digits = z.string().trim().regex(/^\d{5,25}$/);
const schema = z.object({
  // Codigo de un solo uso que entrega Meta al terminar el registro.
  code: z.string().trim().min(10).max(2000).regex(/^\S+$/),
  phoneNumberId: digits,
  wabaId: digits,
  /** Se conecto un numero que ya usa la app WhatsApp Business (coexistencia) en vez de uno nuevo. */
  coexistence: z.boolean().optional(),
});

/** Cambia el codigo del registro integrado por la clave de acceso del negocio. */
async function exchangeCode(d: EmbeddedSignupDeps, code: string): Promise<{ ok: true; token: string } | Failure<"meta_rejected" | "meta_unavailable">> {
  const base = `${(d.baseUrl ?? "https://graph.facebook.com").replace(/\/$/, "")}/${d.apiVersion ?? "v23.0"}`;
  let res: Response;
  try {
    res = await (d.fetch ?? fetch)(`${base}/oauth/access_token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      // Sin redirect_uri: el codigo se obtuvo con el SDK de Facebook en el navegador, no con una redireccion.
      body: new URLSearchParams({ client_id: d.appId, client_secret: d.appSecret, code }).toString(),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    return fail("meta_unavailable");
  }
  const json = (await res.json().catch(() => ({}))) as { access_token?: unknown; error?: unknown };
  if (res.status >= 500) return fail("meta_unavailable");
  if (!res.ok || json.error || typeof json.access_token !== "string" || json.access_token.length < 20) return fail("meta_rejected");
  return { ok: true, token: json.access_token };
}

/** Solo dueño. Devuelve lo mismo que la conexion manual. */
export async function connectEmbeddedSignup(
  db: Database,
  d: EmbeddedSignupDeps,
  ctx: PanelContext,
  raw: unknown,
): Promise<Success<{ displayPhone: string | null; verifiedName: string | null }> | Failure<ChannelError> | (Failure<"invalid"> & { details: string[] })> {
  if (!can(ctx.role, "configure")) return fail("forbidden");
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "invalid", details: ["Meta no entregó los datos del registro. Vuelve a intentarlo."] };
  const input = parsed.data;

  const exchanged = await exchangeCode(d, input.code);
  if (!exchanged.ok) return exchanged;

  const result = await connectChannel(db, d, ctx, { phoneNumberId: input.phoneNumberId, wabaId: input.wabaId, accessToken: exchanged.token });
  if (!result.ok) return result;

  // Queda anotado como se conecto (para soporte y para el aviso de la app en el celular).
  await withTenant(db, { tenantId: ctx.tenantId, userId: ctx.userId }, async (tx) => {
    const [c] = await tx.select().from(channels).where(eq(channels.externalId, input.phoneNumberId)).limit(1);
    if (!c) return;
    await tx
      .update(channels)
      .set({ meta: { ...((c.meta ?? {}) as Record<string, unknown>), signup: "embedded", coexistence: input.coexistence === true } as never, updatedAt: new Date() })
      .where(eq(channels.id, c.id));
    await tx.insert(auditLog).values({
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      action: "channel.embedded_signup",
      entity: "channel",
      entityId: c.id,
      diff: { phoneNumberId: input.phoneNumberId, wabaId: input.wabaId, coexistence: input.coexistence === true } as never, // nunca la clave ni el codigo
    });
  });
  return result;
}
