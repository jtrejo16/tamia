import { disconnectMercadoPago } from "@empleado/inbox";
import { authed, respond } from "@/lib/api";
import { getDb } from "@/lib/server";

export const dynamic = "force-dynamic";

/** POST: quita la cuenta de Mercado Pago del negocio (las ligas ya enviadas siguen funcionando en Mercado Pago). */
export const POST = authed(async (_req, ctx) => respond(await disconnectMercadoPago(getDb(), ctx)));
