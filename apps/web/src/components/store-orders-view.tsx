"use client";

import type { StoreOrderView } from "@empleado/inbox";
import Link from "next/link";
import { useMemo, useState } from "react";
import { api, makeFormatters, usePolling } from "@/lib/client";
import type { Serialized } from "@/lib/types";
import { canAct, usePanel } from "./panel-context";
import { Alert, Badge, Button, Spinner, cx } from "./ui";

type Order = Serialized<StoreOrderView>;
type Filter = "all" | "awaiting_payment" | "paid" | "shipped" | "delivered" | "cancelled";

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: "all", label: "Todos" },
  { id: "awaiting_payment", label: "Esperando pago" },
  { id: "paid", label: "Por enviar" },
  { id: "shipped", label: "Enviados" },
  { id: "delivered", label: "Entregados" },
  { id: "cancelled", label: "Cancelados" },
];

const money = (cents: number) => `$${(cents / 100).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const PAYMENT_STATUS: Record<string, string> = {
  pending: "pago pendiente (por ejemplo OXXO sin pagar)",
  action_required: "el cliente aún no termina de pagar",
  failed: "el pago falló",
  expired: "la orden venció sin pago",
  canceled: "la orden se canceló",
  in_process: "pago en revisión",
  rejected: "el pago fue rechazado",
  cancelled: "el pago se canceló",
  amount_mismatch: "el monto pagado no coincide",
};

function StatusBadge({ o }: { o: Order }) {
  if (o.status === "paid") return <Badge tone="green">Pagado</Badge>;
  if (o.status === "shipped") return <Badge tone="sky">Enviado</Badge>;
  if (o.status === "delivered") return <Badge tone="teal">Entregado</Badge>;
  if (o.status === "cancelled") return <Badge tone="slate">Cancelado</Badge>;
  return o.linkExpired ? <Badge tone="rose">Liga vencida</Badge> : <Badge tone="amber">Esperando pago</Badge>;
}

/** Pedidos de la tienda en linea: los que levanto el asistente, con su liga de pago y su estado. */
export function StoreOrdersView() {
  const panel = usePanel();
  const fmt = useMemo(() => makeFormatters(panel.timezone), [panel.timezone]);
  const [filter, setFilter] = useState<Filter>("all");
  const res = usePolling<{ ok: true; orders: Order[] }>(`/api/store/orders?status=${filter}`, 15000);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const allowed = canAct(panel.role);
  const orders = res.data?.orders;

  const [notice, setNotice] = useState<string | null>(null);
  /** Pedido cuyo formulario de envío está abierto, con lo que se lleva escrito. */
  const [shipping, setShipping] = useState<{ id: string; carrier: string; trackingNumber: string; trackingUrl: string; edit: boolean } | null>(null);

  async function ship(o: Order) {
    if (!shipping) return;
    setBusy(o.id);
    setError(null);
    setNotice(null);
    const { carrier, trackingNumber, trackingUrl } = shipping;
    const r = await api(`/api/store/orders/${o.id}`, { method: "POST", body: { action: "mark_shipped", carrier, trackingNumber, trackingUrl } });
    if (!r.ok) setError(r.message);
    else {
      setNotice(shipping.edit ? `Guardamos los datos de envío del pedido #${o.number}.` : `El pedido #${o.number} quedó como enviado y se le avisó al cliente.`);
      setShipping(null);
    }
    await res.reload();
    setBusy(null);
  }

  async function deliver(o: Order) {
    if (!window.confirm(`¿Marcar el pedido #${o.number} como entregado? Se le avisa al cliente.`)) return;
    setBusy(o.id);
    setError(null);
    setNotice(null);
    const r = await api(`/api/store/orders/${o.id}`, { method: "POST", body: { action: "mark_delivered" } });
    if (!r.ok) setError(r.message);
    else setNotice(`El pedido #${o.number} quedó como entregado y se le avisó al cliente.`);
    await res.reload();
    setBusy(null);
  }

  /** Consulta a Mercado Pago como va el pago (por si el aviso no llego). Si lo rechazaron o venció, se le avisa al cliente. */
  async function checkPayment(o: Order) {
    setBusy(o.id);
    setError(null);
    setNotice(null);
    const r = await api<{ ok: true; outcome: string }>(`/api/store/orders/${o.id}`, { method: "POST", body: { action: "check_payment" } });
    if (!r.ok) setError(r.message);
    else if (r.outcome === "paid") setNotice(`El pedido #${o.number} ya está pagado ✓ Se le avisó al cliente.`);
    else if (r.outcome === "unchanged") setNotice(`Sin cambios en el pedido #${o.number}.`);
    else {
      const status = PAYMENT_STATUS[r.outcome];
      setNotice(`Mercado Pago dice del pedido #${o.number}: ${status ?? r.outcome}.${["failed", "canceled", "expired"].includes(r.outcome) ? " Se le avisó al cliente y puede pedir una liga nueva." : ""}`);
    }
    await res.reload();
    setBusy(null);
  }

  async function act(o: Order, action: "mark_paid" | "cancel") {
    const ask =
      action === "mark_paid"
        ? `¿Marcar el pedido #${o.number} como pagado? Úsalo si te pagó por otro medio (transferencia, efectivo). Se descuentan las piezas y se le avisa al cliente.`
        : `¿Cancelar el pedido #${o.number}? Si después paga con la liga, el pedido vuelve a quedar como pagado.`;
    if (!window.confirm(ask)) return;
    setBusy(o.id);
    setError(null);
    const r = await api(`/api/store/orders/${o.id}`, { method: "POST", body: { action } });
    if (!r.ok) setError(r.message);
    await res.reload();
    setBusy(null);
  }

  const pending = orders?.filter((o) => o.status === "awaiting_payment" && !o.linkExpired).length ?? 0;

  return (
    <div className="scroll-thin h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl space-y-5 p-4 lg:p-8">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900">Ventas</h1>
          <p className="text-sm text-slate-500">
            Pedidos que levantó el asistente. Al pagarse con la liga se marcan solos, se descuentan las piezas y se le confirma al cliente.
            {filter === "all" && pending > 0 ? ` ${pending} esperando pago.` : ""}
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              onClick={() => setFilter(f.id)}
              className={cx("rounded-full px-3 py-1 text-sm font-medium ring-1", filter === f.id ? "bg-teal-700 text-white ring-teal-700" : "bg-white text-slate-700 ring-slate-300 hover:bg-slate-50")}
            >
              {f.label}
            </button>
          ))}
        </div>

        {error && <Alert>{error}</Alert>}
        {notice && <Alert tone="green">{notice}</Alert>}
        {res.error && !orders && <Alert>{res.error.message}</Alert>}

        {!orders ? (
          <div className="flex justify-center p-10 text-slate-400"><Spinner /></div>
        ) : orders.length === 0 ? (
          <div className="rounded-2xl bg-white p-8 text-center shadow-sm ring-1 ring-slate-200">
            <p className="font-medium text-slate-900">{filter === "all" ? "Todavía no hay pedidos" : "No hay pedidos aquí"}</p>
            <p className="mt-1 text-sm text-slate-500">
              {filter === "all" ? (
                <>Cuando un cliente compre por WhatsApp, el pedido aparece aquí. Para cobrar en línea, conecta Mercado Pago en <Link className="font-medium text-teal-700 hover:underline" href="/configuracion?tab=ventas">Ajustes → Ventas</Link>.</>
              ) : (
                "Prueba con otro filtro."
              )}
            </p>
          </div>
        ) : (
          <ul className="space-y-3">
            {orders.map((o) => (
              <li key={o.id} className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-semibold text-slate-900">Pedido #{o.number}</p>
                      <StatusBadge o={o} />
                      {o.stockShortage && <Badge tone="rose">Revisar existencias</Badge>}
                    </div>
                    <p className="text-sm text-slate-600">
                      <Link href={`/clientes/${o.contactId}`} className="font-medium text-slate-800 hover:underline">{o.customerName}</Link>
                      {o.customerPhone && /^\+?\d[\d \-]{6,}$/.test(o.customerPhone) ? ` · ${o.customerPhone}` : ""} · {fmt.dayLabel(o.createdAt)} {fmt.time(o.createdAt)}
                    </p>
                  </div>
                  <p className="text-lg font-semibold tabular-nums text-slate-900">{money(o.totalCents)}</p>
                </div>

                <ul className="mt-3 space-y-1 border-t border-slate-100 pt-3 text-sm">
                  {o.items.map((i, n) => (
                    <li key={n} className="flex justify-between gap-3">
                      <span className="text-slate-700">
                        {i.quantity} × {i.name}
                        {i.variantLabel && <span className="text-slate-500"> · {i.variantLabel}</span>}
                      </span>
                      <span className="tabular-nums text-slate-600">{money(i.unitPriceCents * i.quantity)}</span>
                    </li>
                  ))}
                  <li className="flex justify-between gap-3 text-slate-500">
                    <span>Envío</span>
                    <span className="tabular-nums">{o.shippingCents > 0 ? money(o.shippingCents) : "Gratis"}</span>
                  </li>
                </ul>

                <div className="mt-3 space-y-1 text-sm text-slate-600">
                  <p>
                    <span className="text-slate-500">Enviar a:</span> {o.shippingAddress}
                    {o.mapsUrl && (
                      <>
                        {" · "}
                        <a href={o.mapsUrl} target="_blank" rel="noopener noreferrer" className="font-medium text-teal-700 hover:underline">Ver en el mapa</a>
                      </>
                    )}
                  </p>
                  {o.notes && <p><span className="text-slate-500">Nota:</span> {o.notes}</p>}
                  {o.status === "paid" && o.paidAt && (
                    <p className="text-green-800">Pagado {fmt.dayLabel(o.paidAt)} {fmt.time(o.paidAt)}{o.paymentProvider === "manual" ? " (marcado a mano)" : " con Mercado Pago"}.</p>
                  )}
                  {(o.status === "shipped" || o.status === "delivered") && (
                    <p className="text-sky-800">
                      {o.shippedAt ? `Enviado ${fmt.dayLabel(o.shippedAt)}` : "Enviado"}
                      {o.carrier ? ` por ${o.carrier}` : ""}
                      {o.trackingNumber ? ` · guía ${o.trackingNumber}` : ""}
                      {o.trackingUrl && (
                        <>
                          {" · "}
                          <a href={o.trackingUrl} target="_blank" rel="noopener noreferrer" className="font-medium text-teal-700 hover:underline">Rastrear</a>
                        </>
                      )}
                      {o.status === "delivered" && o.deliveredAt ? ` · entregado ${fmt.dayLabel(o.deliveredAt)}` : ""}
                    </p>
                  )}
                  {o.status === "awaiting_payment" && o.paymentStatus && PAYMENT_STATUS[o.paymentStatus] && <p className="text-amber-800">Mercado Pago: {PAYMENT_STATUS[o.paymentStatus]}.</p>}
                  {o.status === "awaiting_payment" && !o.paymentUrl && <p className="text-amber-800">Sin liga de pago: cobra por otro medio y márcalo como pagado.</p>}
                  {o.status === "cancelled" && <p className="text-slate-500">Cancelado{o.cancelReason ? `: ${o.cancelReason}` : "."}</p>}
                </div>

                {allowed && (o.status === "paid" || o.status === "shipped") && (
                  <div className="mt-3">
                    {shipping?.id === o.id ? (
                      <div className="space-y-2 rounded-xl bg-slate-50 p-3 ring-1 ring-slate-200">
                        <p className="text-sm font-medium text-slate-800">{shipping.edit ? "Datos del envío" : "Marcar como enviado"}</p>
                        <div className="grid gap-2 sm:grid-cols-3">
                          <input className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm" placeholder="Paquetería (opcional)" maxLength={60} value={shipping.carrier} onChange={(e) => setShipping({ ...shipping, carrier: e.target.value })} />
                          <input className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm" placeholder="Número de guía (opcional)" maxLength={80} value={shipping.trackingNumber} onChange={(e) => setShipping({ ...shipping, trackingNumber: e.target.value })} />
                          <input className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm" placeholder="Liga de rastreo (opcional)" maxLength={500} value={shipping.trackingUrl} onChange={(e) => setShipping({ ...shipping, trackingUrl: e.target.value })} />
                        </div>
                        <div className="flex gap-2">
                          <Button className="px-3 py-1.5 text-xs" loading={busy === o.id} onClick={() => ship(o)}>{shipping.edit ? "Guardar" : "Marcar enviado y avisar al cliente"}</Button>
                          <Button variant="ghost" className="px-3 py-1.5 text-xs" disabled={busy === o.id} onClick={() => setShipping(null)}>Cancelar</Button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {o.status === "paid" && <Button className="px-3 py-1.5 text-xs" onClick={() => setShipping({ id: o.id, carrier: "", trackingNumber: "", trackingUrl: "", edit: false })}>Marcar como enviado</Button>}
                        {o.status === "shipped" && <Button variant="secondary" className="px-3 py-1.5 text-xs" onClick={() => setShipping({ id: o.id, carrier: o.carrier ?? "", trackingNumber: o.trackingNumber ?? "", trackingUrl: o.trackingUrl ?? "", edit: true })}>Editar guía</Button>}
                        <Button variant={o.status === "shipped" ? "primary" : "secondary"} className="px-3 py-1.5 text-xs" loading={busy === o.id} onClick={() => deliver(o)}>Marcar como entregado</Button>
                      </div>
                    )}
                  </div>
                )}

                {o.status === "awaiting_payment" && (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {o.paymentUrl && !o.linkExpired && (
                      <Button variant="secondary" className="px-3 py-1.5 text-xs" onClick={() => void navigator.clipboard?.writeText(o.paymentUrl!)}>Copiar liga de pago</Button>
                    )}
                    {allowed && (
                      <>
                        {o.paymentUrl && o.paymentProvider === "mercadopago" && <Button variant="secondary" className="px-3 py-1.5 text-xs" loading={busy === o.id} onClick={() => checkPayment(o)}>Revisar pago</Button>}
                        <Button className="px-3 py-1.5 text-xs" loading={busy === o.id} onClick={() => act(o, "mark_paid")}>Marcar como pagado</Button>
                        <Button variant="ghost" className="px-3 py-1.5 text-xs text-rose-700" disabled={busy === o.id} onClick={() => act(o, "cancel")}>Cancelar</Button>
                      </>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
