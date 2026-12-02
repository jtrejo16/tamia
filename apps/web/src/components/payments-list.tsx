"use client";

import type { SubscriptionPayment } from "@empleado/inbox";
import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import type { Serialized } from "@/lib/types";
import { Alert, Badge, Spinner } from "./ui";

type Payment = Serialized<SubscriptionPayment>;

const STATUS: Record<string, { label: string; tone: "green" | "amber" | "rose" | "slate" }> = {
  approved: { label: "Pagado", tone: "green" },
  processed: { label: "Procesado", tone: "green" },
  authorized: { label: "Autorizado", tone: "green" },
  pending: { label: "Pendiente", tone: "amber" },
  in_process: { label: "En proceso", tone: "amber" },
  scheduled: { label: "Programado", tone: "slate" },
  recycling: { label: "Reintentando", tone: "amber" },
  rejected: { label: "Rechazado", tone: "rose" },
  cancelled: { label: "Cancelado", tone: "slate" },
  refunded: { label: "Reembolsado", tone: "slate" },
  charged_back: { label: "Contracargo", tone: "rose" },
};

const money = (n: number) => n.toLocaleString("es-MX", { style: "currency", currency: "MXN" });
const day = (iso: string) => new Date(iso).toLocaleDateString("es-MX", { day: "numeric", month: "short", year: "numeric" });

/** Historial de cobros de la suscripcion (en vivo desde Mercado Pago). `url` es el POST que los devuelve. */
export function PaymentsList({ url, body, refreshKey }: { url: string; body?: Record<string, unknown>; refreshKey?: unknown }) {
  const [payments, setPayments] = useState<Payment[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      const res = await api<{ ok: true; payments: Payment[] }>(url, { method: "POST", body: body ?? {} });
      if (!live) return;
      if (res.ok) {
        setPayments(res.payments);
        setError(null);
      } else setError(res.message);
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, refreshKey]);

  if (error) return <Alert tone="amber">{error}</Alert>;
  if (!payments) return <div className="flex justify-center p-4 text-slate-400"><Spinner /></div>;
  if (payments.length === 0) return <p className="text-sm text-slate-500">Todavía no hay cobros. El primero aparece aquí cuando se cobre.</p>;
  return (
    <ul className="divide-y divide-slate-100 text-sm">
      {payments.map((p) => {
        const s = STATUS[p.status] ?? { label: p.status, tone: "slate" as const };
        return (
          <li key={p.id} className="flex items-center justify-between gap-3 py-2">
            <div>
              <p className="font-medium text-slate-900">{money(p.amountMxn)}</p>
              <p className="text-xs text-slate-500">{day(p.at)}{p.method ? ` · ${p.method === "card" ? "Tarjeta" : p.method}` : ""}</p>
            </div>
            <Badge tone={s.tone}>{s.label}</Badge>
          </li>
        );
      })}
    </ul>
  );
}
