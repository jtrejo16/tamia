import { operatorRefreshSubscription, operatorCancelSubscription, operatorEndTrial, operatorPaymentHistory, operatorChangeComped, operatorChangeStatus, operatorChangeVertical, operatorChangeVoiceAddon, operatorExtendTrial, operatorPrepareDemo, operatorSetTrialUntil } from "@empleado/inbox";
import { NextResponse } from "next/server";
import { authed, failure, readJson, respond, str } from "@/lib/api";
import { UUID } from "@/lib/operator";
import { getDb, getMercadoPago } from "@/lib/server";

export const dynamic = "force-dynamic";

/** status | comped | payments | refresh-subscription | cancel-subscription | end-trial | extend-trial | trial-until | vertical | voice-addon | demo — el permiso lo valida la base de datos (users.is_operator). */
export const POST = authed<{ action: string }>(async (req, ctx, { action }) => {
  const body = await readJson(req);
  const tenantId = str(body.tenantId);
  if (!UUID.test(tenantId)) return failure("bad_request");
  if (action === "status") return respond(await operatorChangeStatus(getDb(), ctx.userId, tenantId, body.status));
  if (action === "comped") return respond(await operatorChangeComped(getDb(), ctx.userId, tenantId, body.on === true));
  if (action === "voice-addon") return respond(await operatorChangeVoiceAddon(getDb(), ctx.userId, tenantId, body.on));
  if (action === "vertical") return respond(await operatorChangeVertical(getDb(), ctx.userId, tenantId, body.vertical));
  if (action === "payments") return respond(await operatorPaymentHistory(getDb(), ctx.userId, tenantId, getMercadoPago()));
  if (action === "cancel-subscription") return respond(await operatorCancelSubscription(getDb(), ctx.userId, tenantId, getMercadoPago()));
  if (action === "refresh-subscription") return respond(await operatorRefreshSubscription(getDb(), ctx.userId, tenantId, getMercadoPago()));
  if (action === "end-trial") return respond(await operatorEndTrial(getDb(), ctx.userId, tenantId, getMercadoPago()));
  if (action === "demo") return respond(await operatorPrepareDemo(getDb(), ctx.userId, tenantId));
  if (action === "extend-trial") return respond(await operatorExtendTrial(getDb(), ctx.userId, tenantId, body.days));
  if (action === "trial-until") {
    const r = await operatorSetTrialUntil(getDb(), ctx.userId, tenantId, body.until);
    if (!r.ok && r.error === "invalid") return NextResponse.json({ ok: false, error: "invalid", message: "La fecha no es válida: debe ser futura y de a lo más un año." }, { status: 400 });
    if (!r.ok && r.error === "not_found") return NextResponse.json({ ok: false, error: "not_found", message: "Ese negocio no tiene la suscripción en prueba, así que no se puede fijar una fecha de prueba." }, { status: 404 });
    return respond(r);
  }
  return failure("not_found");
});
