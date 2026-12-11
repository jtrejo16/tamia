import "server-only";
import { createStorePaymentLinks, type MercadoPagoAppDeps } from "@empleado/inbox";
import type { PaymentLinks } from "@empleado/agent";
import { parseKey } from "@empleado/shared";
import { env, getDb } from "./server";

/**
 * App de Mercado Pago de Jovia (para que cada negocio conecte SU cuenta y cobre con sus propias ligas). null si el servidor
 * no tiene MERCADOPAGO_CLIENT_ID / MERCADOPAGO_CLIENT_SECRET: entonces no se ofrece conectar.
 */
export function mercadoPagoStoreDeps(): MercadoPagoAppDeps | null {
  const clientId = process.env.MERCADOPAGO_CLIENT_ID?.trim();
  const clientSecret = process.env.MERCADOPAGO_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;
  // MERCADOPAGO_TEST_MODE=true mientras se prueba con credenciales y cuentas de prueba; se quita al salir a produccion.
  return { clientId, clientSecret, key: parseKey(env("ENCRYPTION_KEY")), testMode: process.env.MERCADOPAGO_TEST_MODE?.trim() === "true" };
}

export function storePaymentLinks(): PaymentLinks | undefined {
  const deps = mercadoPagoStoreDeps();
  return deps ? createStorePaymentLinks(getDb(), deps) : undefined;
}

export const MP_STATE_PURPOSE = "mpstore";
