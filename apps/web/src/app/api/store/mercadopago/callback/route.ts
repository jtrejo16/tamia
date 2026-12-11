import { connectMercadoPago } from "@empleado/inbox";
import { NextResponse, type NextRequest } from "next/server";
import { verifyState } from "@/lib/facebook";
import { MP_STATE_PURPOSE, mercadoPagoStoreDeps } from "@/lib/mercadopago-store";
import { getDb, publicBaseUrl } from "@/lib/server";
import { getValidSession } from "@/lib/session";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Mercado Pago regresa aqui con ?code=...&state=... */
export async function GET(req: NextRequest) {
  const base = publicBaseUrl(req.nextUrl.origin);
  const back = (code: string) => NextResponse.redirect(`${base}/configuracion?tab=ventas&mp=${code}`);

  const valid = await getValidSession();
  if (!valid) return NextResponse.redirect(`${base}/login`);
  const deps = mercadoPagoStoreDeps();
  if (!deps || valid.ctx.role !== "owner") return back("forbidden");

  const params = req.nextUrl.searchParams;
  if (params.get("error")) return back("denied");
  const code = params.get("code");
  // El state debe ser el que firmamos para ESTE usuario y negocio (evita que otro complete tu conexion).
  if (!code || !verifyState(params.get("state"), valid.session.uid, valid.session.tid, MP_STATE_PURPOSE)) return back("invalid");

  const res = await connectMercadoPago(getDb(), deps, valid.ctx, { code, redirectUri: `${base}/api/store/mercadopago/callback` });
  return back(res.ok ? "ok" : res.error);
}
