import { auditLog, notificationSettings, storeOrderItems, storeOrders, storeOrdersToCheck, storeOrdersToNotify, storeOrdersToRemind, tenants, withTenant, type Database } from "@empleado/db";
import { checkStoreOrderPayment, remindStoreOrderPayment, sendEmail, type EmailDeps, type MercadoPagoAppDeps } from "@empleado/inbox";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import type { Logger } from "../config";

/**
 * Avisa al EQUIPO (por correo) cuando un pedido de la tienda queda PAGADO: es cuando hay que empacarlo y enviarlo.
 * Mismos destinatarios de "Avisos al equipo". Se reclama el pedido antes de enviar para no duplicar con mas de un worker.
 */

export interface StoreOrderNotifyDeps {
  db: Database;
  email: EmailDeps | null;
  sendEmail?: typeof sendEmail;
  baseUrl: string | null;
  now?: () => Date;
  log?: Logger;
}

const money = (cents: number) => `$${(cents / 100).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MXN`;

export function createStoreOrderNotifier(deps: StoreOrderNotifyDeps) {
  const log = deps.log ?? (() => {});
  const send = deps.sendEmail ?? sendEmail;

  return async (job: { tenantId: string; orderId: string }): Promise<"sent" | "skipped" | "failed"> => {
    const { tenantId, orderId } = job;
    const loaded = await withTenant(deps.db, { tenantId }, async (tx) => {
      const [order] = await tx.select().from(storeOrders).where(eq(storeOrders.id, orderId));
      if (!order) return null;
      const [settings] = await tx.select().from(notificationSettings);
      const [tenant] = await tx.select({ name: tenants.name }).from(tenants).where(eq(tenants.id, tenantId));
      const items = await tx.select().from(storeOrderItems).where(eq(storeOrderItems.orderId, orderId)).orderBy(asc(storeOrderItems.sortOrder));
      return { order, settings, tenantName: tenant?.name ?? "tu tienda", items };
    });
    if (!loaded || !loaded.settings?.enabled || loaded.order.notifiedAt || loaded.order.status !== "paid") return "skipped";
    const recipients = loaded.settings.recipients.filter((r) => r.enabled && r.kind === "email");
    if (recipients.length === 0 || !deps.email) return "skipped";

    const claimed = await withTenant(deps.db, { tenantId }, (tx) =>
      tx.update(storeOrders).set({ notifiedAt: deps.now?.() ?? new Date() }).where(and(eq(storeOrders.id, orderId), isNull(storeOrders.notifiedAt))).returning({ id: storeOrders.id }),
    );
    if (claimed.length === 0) return "skipped";

    const { order, items } = loaded;
    const detail = items.map((i) => `  • ${i.quantity} × ${i.name}${i.variantLabel ? ` (${i.variantLabel})` : ""}${i.sku ? ` [${i.sku}]` : ""}`).join("\n");
    const url = `${(deps.baseUrl ?? "https://www.jovia.mx").replace(/\/$/, "")}/ventas`;
    const text =
      `Pedido PAGADO #${order.number} en ${loaded.tenantName} (${order.paymentProvider === "manual" ? "marcado a mano" : "Mercado Pago"}).\n\n` +
      `Cliente: ${order.customerName}${order.customerPhone ? ` (${order.customerPhone})` : ""}\n` +
      `Enviar a: ${order.shippingAddress}\n` +
      (order.latitude !== null && order.longitude !== null ? `Mapa: https://www.google.com/maps?q=${order.latitude},${order.longitude}\n` : "") +
      `\n${detail}\n\n` +
      `Envío: ${order.shippingCents > 0 ? money(order.shippingCents) : "gratis"}\nTotal: ${money(order.totalCents)}` +
      (order.stockShortage ? "\n\n⚠️ Algunas piezas ya no alcanzaban en existencias: revisa antes de enviar." : "") +
      (order.notes ? `\nNota: ${order.notes}` : "") +
      `\n\nVer pedidos: ${url}\n\n— Jovia`;

    let sent = 0;
    for (const r of recipients) {
      try {
        await send(deps.email, { to: r.address, subject: `Pedido pagado #${order.number} · ${order.customerName} · ${money(order.totalCents)}`, text });
        sent++;
      } catch (error) {
        log("store_orders.notify_recipient_failed", { tenantId, orderId, error: error instanceof Error ? error.message : String(error) });
      }
    }
    if (sent === 0) {
      await withTenant(deps.db, { tenantId }, (tx) => tx.update(storeOrders).set({ notifiedAt: null, notifyAttempts: sql`${storeOrders.notifyAttempts} + 1` }).where(eq(storeOrders.id, orderId)));
      return "failed";
    }
    await withTenant(deps.db, { tenantId }, (tx) =>
      tx.insert(auditLog).values({ tenantId, action: "store_order.notified", entity: "store_order", entityId: orderId, diff: { number: order.number, email: sent } as never }),
    );
    return "sent";
  };
}

/** Revisa que pedidos pagados faltan por avisar. Lo llama el worker cada minuto. */
export function createStoreOrderScanner(deps: StoreOrderNotifyDeps) {
  const notify = createStoreOrderNotifier(deps);
  return async (): Promise<{ sent: number; skipped: number; errors: number }> => {
    const due = await storeOrdersToNotify(deps.db, 50);
    const out = { sent: 0, skipped: 0, errors: 0 };
    for (const job of due) {
      try {
        const r = await notify(job);
        if (r === "sent") out.sent++;
        else if (r === "failed") out.errors++;
        else out.skipped++;
      } catch (error) {
        out.errors++;
        deps.log?.("store_orders.scan_error", { ...job, error: error instanceof Error ? error.message : String(error) });
      }
    }
    return out;
  };
}

export interface StorePaymentCheckDeps {
  db: Database;
  mp: MercadoPagoAppDeps;
  /** Encola el mensaje al cliente (pago acreditado, rechazado o vencido). */
  enqueueOutbound: (job: { tenantId: string; messageId: string }) => Promise<unknown>;
  now?: () => Date;
  log?: Logger;
}

/**
 * Revisa los pedidos que siguen esperando pago preguntando a Mercado Pago, por si el aviso (webhook) no llego. Si se acredito, lo
 * marca pagado; si lo rechazaron o vencio, le avisa al cliente una sola vez. Lo llama el worker cada pocos minutos.
 */
export function createStorePaymentChecker(deps: StorePaymentCheckDeps) {
  return async (): Promise<{ changed: number; errors: number }> => {
    const due = await storeOrdersToCheck(deps.db, 50);
    const out = { changed: 0, errors: 0 };
    for (const job of due) {
      try {
        const r = await checkStoreOrderPayment(deps.db, deps.mp, job.tenantId, job.orderId, deps.now?.());
        if (r && (r.status === "paid" || (r.status === "updated" && r.messageId))) {
          out.changed++;
          const messageId = r.messageId;
          if (messageId) await deps.enqueueOutbound({ tenantId: job.tenantId, messageId }).catch(() => {});
        }
      } catch (error) {
        out.errors++;
        deps.log?.("store_orders.check_error", { ...job, error: error instanceof Error ? error.message : String(error) });
      }
    }
    return out;
  };
}

export interface StoreReminderDeps {
  db: Database;
  enqueueOutbound: (job: { tenantId: string; messageId: string }) => Promise<unknown>;
  now?: () => Date;
  log?: Logger;
}

/** Recuerda UNA vez el pago a los pedidos con liga sin pagar (segun las horas del negocio). Lo llama el worker cada minuto. */
export function createStoreReminderScanner(deps: StoreReminderDeps) {
  return async (): Promise<{ sent: number; skipped: number; errors: number }> => {
    const due = await storeOrdersToRemind(deps.db, 50);
    const out = { sent: 0, skipped: 0, errors: 0 };
    for (const job of due) {
      try {
        const r = await remindStoreOrderPayment(deps.db, job.tenantId, job.orderId, deps.now?.());
        if (r.status === "sent") {
          out.sent++;
          if (r.messageId) await deps.enqueueOutbound({ tenantId: job.tenantId, messageId: r.messageId }).catch(() => {});
        } else out.skipped++;
      } catch (error) {
        out.errors++;
        deps.log?.("store_orders.remind_error", { ...job, error: error instanceof Error ? error.message : String(error) });
      }
    }
    return out;
  };
}
