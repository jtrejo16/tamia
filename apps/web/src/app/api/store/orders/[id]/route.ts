import { refreshStoreOrderPayment, updateStoreOrder } from "@empleado/inbox";
import { authed, failure, readJson, respond } from "@/lib/api";
import { mercadoPagoStoreDeps } from "@/lib/mercadopago-store";
import { getDb, getEnqueue, notifyChange } from "@/lib/server";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** POST /api/store/orders/:id { action: "mark_paid" | "cancel" | "check_payment", reason? } — check_payment consulta a Mercado Pago como va el pago. */
export const POST = authed<{ id: string }>(async (req, ctx, { id }) => {
  if (!UUID.test(id)) return failure("not_found");
  const body = await readJson(req);
  if (body.action === "check_payment") {
    const deps = mercadoPagoStoreDeps();
    if (!deps) return failure("provider_error");
    const c = await refreshStoreOrderPayment(getDb(), deps, ctx, id);
    if (!c.ok) return respond(c);
    const out = c.result;
    if (out.status === "paid" || out.status === "updated") {
      if (out.messageId) await getEnqueue().outbound({ tenantId: ctx.tenantId, messageId: out.messageId }).catch(() => {});
      notifyChange();
    }
    return respond({ ok: true, outcome: out.status === "ignored" ? "unchanged" : out.status === "paid" ? "paid" : out.paymentStatus });
  }
  const r = await updateStoreOrder(getDb(), ctx, id, body);
  if (r.ok) {
    // La confirmacion al cliente (si se marco pagado); si falla encolarla, el barrido del worker la manda.
    if (r.messageId) await getEnqueue().outbound({ tenantId: ctx.tenantId, messageId: r.messageId }).catch(() => {});
    notifyChange();
  }
  return respond(r);
});
