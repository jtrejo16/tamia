import type { BillingView } from "@empleado/inbox";

/** Aviso de la franja superior del panel: prueba sin plan elegido, o suscripcion cancelada con acceso que sigue corriendo. */
export type AccessBanner = { kind: "trial" | "canceled"; endsAt: string };

export function accessBanner(billing: BillingView): AccessBanner | null {
  const s = billing.subscription;
  if (!s || !billing.access.allowed) return null;
  // Con tarjeta autorizada ya eligio plan: no se le insiste con la prueba.
  if (s.status === "trialing" && !s.cardAuthorized && s.trialEndsAt) return { kind: "trial", endsAt: s.trialEndsAt.toISOString() };
  if (s.status === "canceled" && s.accessEndsAt) return { kind: "canceled", endsAt: s.accessEndsAt.toISOString() };
  return null;
}
