import { auditLog, tenants, withTenant, type Database } from "@empleado/db";
import { eq } from "drizzle-orm";
import { can, fail, type Failure, type PanelContext, type Success } from "./types";

/**
 * Apariencia del panel de cada negocio: por ahora, su logo.
 * El navegador lo reduce (maximo 512 px) antes de subirlo, asi que aqui solo se acepta una imagen pequeña.
 */
export const LOGO_MAX_CHARS = 300_000; // ~220 KB de imagen en base64
const LOGO_PATTERN = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

export interface Appearance {
  logo: string | null;
}

export async function getAppearance(db: Database, ctx: PanelContext): Promise<Appearance> {
  return withTenant(db, { tenantId: ctx.tenantId, userId: ctx.userId }, async (tx) => {
    const [t] = await tx.select({ logo: tenants.logo }).from(tenants).where(eq(tenants.id, ctx.tenantId));
    return { logo: t?.logo ?? null };
  });
}

/** Guarda (o quita, con null) el logo. Solo el dueño. */
export async function setLogo(
  db: Database,
  ctx: PanelContext,
  logo: string | null,
): Promise<Success | Failure<"forbidden" | "invalid_logo" | "logo_too_large">> {
  if (!can(ctx.role, "configure")) return fail("forbidden");
  if (logo !== null) {
    if (logo.length > LOGO_MAX_CHARS) return fail("logo_too_large");
    if (!LOGO_PATTERN.test(logo)) return fail("invalid_logo");
  }
  return withTenant(db, { tenantId: ctx.tenantId, userId: ctx.userId }, async (tx) => {
    await tx.update(tenants).set({ logo, updatedAt: new Date() }).where(eq(tenants.id, ctx.tenantId));
    await tx.insert(auditLog).values({
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      action: logo ? "config.logo.updated" : "config.logo.removed",
      entity: "config",
      entityId: ctx.tenantId,
      diff: null as never,
    });
    return { ok: true as const };
  });
}
