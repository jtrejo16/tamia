import { buildMercadoPagoAuthUrl } from "@empleado/inbox";
import { NextResponse, type NextRequest } from "next/server";
import { makeState } from "@/lib/facebook";
import { MP_STATE_PURPOSE, mercadoPagoStoreDeps } from "@/lib/mercadopago-store";
import { publicBaseUrl } from "@/lib/server";
import { getValidSession } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Inicia "Conectar Mercado Pago" (solo dueño): redirige a Mercado Pago con un state firmado. */
export async function GET(req: NextRequest) {
  const base = publicBaseUrl(req.nextUrl.origin);
  const back = (code: string) => NextResponse.redirect(`${base}/configuracion?tab=ventas&mp=${code}`);

  const valid = await getValidSession();
  if (!valid) return NextResponse.redirect(`${base}/login`);
  if (valid.ctx.role !== "owner") return back("forbidden");
  const deps = mercadoPagoStoreDeps();
  if (!deps) return back("unavailable");

  return NextResponse.redirect(
    buildMercadoPagoAuthUrl(deps, {
      redirectUri: `${base}/api/store/mercadopago/callback`,
      state: makeState(valid.session.uid, valid.session.tid, MP_STATE_PURPOSE),
    }),
  );
}
