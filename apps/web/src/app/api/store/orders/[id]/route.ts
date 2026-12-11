import { updateStoreOrder } from "@empleado/inbox";
import { authed, failure, readJson, respond } from "@/lib/api";
import { getDb, getEnqueue, notifyChange } from "@/lib/server";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** POST /api/store/orders/:id { action: "mark_paid" | "cancel", reason? } */
export const POST = authed<{ id: string }>(async (req, ctx, { id }) => {
  if (!UUID.test(id)) return failure("not_found");
  const r = await updateStoreOrder(getDb(), ctx, id, await readJson(req));
  if (r.ok) {
    // La confirmacion al cliente (si se marco pagado); si falla encolarla, el barrido del worker la manda.
    if (r.messageId) await getEnqueue().outbound({ tenantId: ctx.tenantId, messageId: r.messageId }).catch(() => {});
    notifyChange();
  }
  return respond(r);
});
