import { handleStoreOrderNotice } from "@empleado/inbox";
import { NextResponse, type NextRequest } from "next/server";
import { mercadoPagoStoreDeps } from "@/lib/mercadopago-store";
import { getDb, getEnqueue, notifyChange } from "@/lib/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Avisos de pago de las ligas de la tienda (Checkout Pro con la API de Orders). Mercado Pago manda TODOS los avisos de la app de
 * Jovia a esta URL ("Configuracion de Webhooks", tema "Order") y trae la cuenta vendedora (user_id), con la que se ubica al
 * negocio. Es publico por naturaleza, asi que no se confia en el contenido: solo se toman la cuenta y el id de la orden, y la
 * orden se consulta a Mercado Pago con el token del negocio (que sea de su cuenta y del monto del pedido).
 * Responder 200 a lo que no aplica evita reintentos inutiles.
 */
export async function POST(req: NextRequest) {
  const deps = mercadoPagoStoreDeps();
  if (!deps) return NextResponse.json({ ok: false }, { status: 503 });

  const body = (await req.json().catch(() => ({}))) as { type?: string; topic?: string; user_id?: string | number; data?: { id?: string | number } };
  const q = req.nextUrl.searchParams;
  const type = q.get("type") ?? q.get("topic") ?? body.type ?? body.topic ?? "";
  const mpOrderId = q.get("data.id") ?? q.get("id") ?? (body.data?.id != null ? String(body.data.id) : null);
  const accountId = body.user_id != null ? String(body.user_id) : null;
  if (type !== "order" || !mpOrderId || !/^[A-Za-z0-9]{10,40}$/.test(mpOrderId) || !accountId || !/^\d{1,20}$/.test(accountId)) return NextResponse.json({ ok: true });

  try {
    const r = await handleStoreOrderNotice(getDb(), deps, { accountId, mpOrderId });
    if (r.status === "paid" || r.status === "updated") {
      if (r.messageId) await getEnqueue().outbound({ tenantId: r.tenantId, messageId: r.messageId }).catch(() => {});
      notifyChange();
    }
    if (r.status === "ignored" && r.reason !== "already") console.warn(`[mp-orders-webhook] aviso ignorado: ${r.reason}`);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[mp-orders-webhook]", error instanceof Error ? error.message : error);
    return NextResponse.json({ ok: false }, { status: 500 }); // Mercado Pago reintenta
  }
}
