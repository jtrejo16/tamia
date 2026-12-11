import { handleStorePaymentNotice } from "@empleado/inbox";
import { NextResponse, type NextRequest } from "next/server";
import { mercadoPagoStoreDeps } from "@/lib/mercadopago-store";
import { getDb, getEnqueue, notifyChange } from "@/lib/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Avisos de pago de las ligas de la tienda (cuenta de Mercado Pago DEL NEGOCIO). Publico por naturaleza, asi que no se confia
 * en el contenido: solo se toma el id del pago y se consulta a Mercado Pago con el token del negocio (que el cobro sea de su
 * cuenta y del monto del pedido). Responder 200 a lo que no aplica evita reintentos inutiles.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ tenantId: string }> }) {
  const { tenantId } = await params;
  const deps = mercadoPagoStoreDeps();
  if (!deps) return NextResponse.json({ ok: false }, { status: 503 });
  if (!UUID.test(tenantId)) return NextResponse.json({ ok: true });

  const body = (await req.json().catch(() => ({}))) as { type?: string; topic?: string; action?: string; data?: { id?: string | number }; resource?: string };
  const q = req.nextUrl.searchParams;
  const type = q.get("type") ?? q.get("topic") ?? body.type ?? body.topic ?? "";
  const rawId = q.get("data.id") ?? q.get("id") ?? (body.data?.id != null ? String(body.data.id) : null) ?? (typeof body.resource === "string" ? body.resource.split("/").pop() ?? null : null);
  if (type !== "payment" || !rawId || !/^\d{1,20}$/.test(rawId)) return NextResponse.json({ ok: true });

  try {
    const r = await handleStorePaymentNotice(getDb(), deps, { tenantId, paymentId: rawId });
    if (r.status === "paid") {
      if (r.messageId) await getEnqueue().outbound({ tenantId, messageId: r.messageId }).catch(() => {});
      notifyChange();
    }
    if (r.status === "ignored" && r.reason !== "already") console.warn(`[mp-store-webhook] aviso ignorado: ${r.reason}`);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[mp-store-webhook]", error instanceof Error ? error.message : error);
    return NextResponse.json({ ok: false }, { status: 500 }); // Mercado Pago reintenta
  }
}
