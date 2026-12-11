import { getStoreSalesSettings, saveStoreSalesSettings } from "@empleado/inbox";
import { NextResponse } from "next/server";
import { authed, readJson, respond } from "@/lib/api";
import { mercadoPagoStoreDeps } from "@/lib/mercadopago-store";
import { getDb } from "@/lib/server";

export const dynamic = "force-dynamic";

/**
 *  GET  /api/store/settings  cuenta de Mercado Pago, envio y vigencia de la liga
 *  POST /api/store/settings  { shippingFee, freeShippingFrom, paymentLinkHours } (montos en pesos)
 */
export const GET = authed(async (_req, ctx) => {
  const r = await getStoreSalesSettings(getDb(), ctx, { mercadoPagoAvailable: Boolean(mercadoPagoStoreDeps()) });
  return r.ok ? NextResponse.json(r) : respond(r);
});

export const POST = authed(async (req, ctx) => respond(await saveStoreSalesSettings(getDb(), ctx, await readJson(req))));
