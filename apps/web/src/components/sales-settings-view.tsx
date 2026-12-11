"use client";

import type { StoreSalesSettingsView } from "@empleado/inbox";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/client";
import type { Serialized } from "@/lib/types";
import { Alert, Badge, Button, Spinner } from "./ui";

type Settings = Serialized<StoreSalesSettingsView>;
type Notice = { tone: "green" | "rose" | "amber"; text: string };

const field =
  "w-full rounded-lg bg-white px-3 py-2 text-sm text-slate-900 ring-1 ring-slate-300 placeholder:text-slate-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 disabled:bg-slate-50";

const MP_MESSAGES: Record<string, Notice> = {
  ok: { tone: "green", text: "Mercado Pago conectado ✓. Desde ahora el asistente manda ligas de pago de tu cuenta." },
  denied: { tone: "amber", text: "No se conectó: cancelaste o no diste el permiso en Mercado Pago." },
  invalid: { tone: "rose", text: "La conexión expiró o no era válida. Vuelve a intentarlo." },
  forbidden: { tone: "rose", text: "Solo el dueño del negocio puede conectar Mercado Pago." },
  unavailable: { tone: "amber", text: "Mercado Pago todavía no está configurado en el servidor. Contacta a soporte." },
  mp_rejected: { tone: "rose", text: "Mercado Pago rechazó la conexión. Inténtalo de nuevo." },
  mp_down: { tone: "rose", text: "Mercado Pago no respondió. Inténtalo en unos minutos." },
};

const pesos = (cents: number | null) => (cents === null ? "" : (cents / 100).toFixed(cents % 100 ? 2 : 0));

/** Pestaña "Ventas" de Ajustes (tienda en linea): cuenta de Mercado Pago, costo de envio y vigencia de la liga. */
export function SalesTab({ editable }: { editable: boolean }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [form, setForm] = useState({ shippingFee: "", freeShippingFrom: "", paymentLinkHours: "48", paymentReminderHours: "3" });
  const [notice, setNotice] = useState<Notice | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState<"save" | "disconnect" | "templates" | null>(null);

  const load = useCallback(async () => {
    const res = await api<{ ok: true; settings: Settings }>("/api/store/settings");
    if (!res.ok) return setNotice({ tone: "rose", text: res.message });
    setSettings(res.settings);
    setForm({ shippingFee: pesos(res.settings.shippingFeeCents), freeShippingFrom: pesos(res.settings.freeShippingFromCents), paymentLinkHours: String(res.settings.paymentLinkHours), paymentReminderHours: String(res.settings.paymentReminderHours) });
  }, []);

  useEffect(() => {
    void load();
    // Al volver de Mercado Pago: ?tab=ventas&mp=<resultado>
    const mp = new URLSearchParams(window.location.search).get("mp");
    if (mp && MP_MESSAGES[mp]) setNotice(MP_MESSAGES[mp]!);
    if (mp) window.history.replaceState(null, "", "/configuracion?tab=ventas");
  }, [load]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy("save");
    setErrors([]);
    const res = await api<{ ok: true }>("/api/store/settings", { method: "POST", body: { ...form, paymentLinkHours: Number(form.paymentLinkHours), paymentReminderHours: Number(form.paymentReminderHours) } });
    setBusy(null);
    if (!res.ok) {
      setErrors(res.details ?? [res.message]);
      return;
    }
    setNotice({ tone: "green", text: "Guardado. El asistente usa estos montos desde el siguiente pedido." });
    await load();
  }

  async function createTemplates() {
    setBusy("templates");
    const res = await api<{ ok: true; template: { created: string[]; existing: string[] } }>("/api/features/tienda", { method: "POST" });
    setBusy(null);
    setNotice(res.ok ? { tone: "green", text: res.template.created.length ? "Pedimos las plantillas a WhatsApp. Meta las revisa (suele tardar unos minutos u horas); mientras tanto los avisos salen con texto normal." : "Las plantillas ya estaban creadas." } : { tone: "rose", text: res.message });
    await load();
  }

  async function disconnect() {
    if (!window.confirm("¿Desconectar Mercado Pago? Las ligas que ya se mandaron siguen funcionando, pero el asistente ya no podrá generar nuevas.")) return;
    setBusy("disconnect");
    const res = await api("/api/store/mercadopago/disconnect", { method: "POST" });
    setBusy(null);
    setNotice(res.ok ? { tone: "green", text: "Mercado Pago desconectado." } : { tone: "rose", text: res.message });
    await load();
  }

  if (!settings) return notice ? <Alert tone={notice.tone}>{notice.text}</Alert> : <div className="flex justify-center p-10 text-slate-400"><Spinner /></div>;
  const c = settings.connection;
  const fee = Number(form.shippingFee || 0);
  const free = form.freeShippingFrom.trim() ? Number(form.freeShippingFrom) : null;

  return (
    <div className="space-y-4">
      {notice && <Alert tone={notice.tone}><p className="font-medium">{notice.text}</p></Alert>}

      <section className="space-y-3 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="font-semibold text-slate-900">Cobro con Mercado Pago</h2>
          {!c.connected ? <Badge tone="slate">Sin conectar</Badge> : c.status === "error" ? <Badge tone="rose">Requiere reconectar</Badge> : <Badge tone="green">Conectado</Badge>}
          {c.connected && c.liveMode === false && <Badge tone="amber">Modo de prueba</Badge>}
        </div>

        {c.connected ? (
          <>
            <p className="text-sm text-slate-600">
              Cuenta: <strong>{c.accountLabel ?? "Mercado Pago"}</strong>. Cuando el cliente confirma su pedido, el asistente le manda una liga de pago de tu cuenta.
              El dinero llega directo a tu Mercado Pago; Jovia nunca lo toca.
            </p>
            {c.status === "error" && <Alert tone="rose">{c.lastError ?? "Hay que volver a conectar tu cuenta."}</Alert>}
          </>
        ) : (
          <p className="text-sm text-slate-600">
            Conecta tu cuenta de Mercado Pago y el asistente mandará la liga de pago al confirmar cada pedido (tarjeta, OXXO o saldo). Al pagarse, el pedido se marca solo,
            se descuentan las piezas y se le confirma al cliente. Sin cuenta conectada, el asistente te pasa el pedido para que tú cobres.
          </p>
        )}
        {!settings.mercadoPagoAvailable && <Alert tone="amber">Mercado Pago todavía no está configurado en el servidor. Contacta a soporte.</Alert>}

        {editable ? (
          <div className="flex flex-wrap gap-2">
            {/* Navegacion completa (redirige a Mercado Pago), no una llamada fetch. */}
            <a
              href={settings.mercadoPagoAvailable ? "/api/store/mercadopago/start" : undefined}
              aria-disabled={!settings.mercadoPagoAvailable}
              className={`inline-flex items-center rounded-lg px-4 py-2 text-sm font-medium text-white ${settings.mercadoPagoAvailable ? "bg-teal-700 hover:bg-teal-800" : "cursor-not-allowed bg-slate-300"}`}
            >
              {c.connected ? "Reconectar Mercado Pago" : "Conectar Mercado Pago"}
            </a>
            {c.connected && <Button variant="secondary" loading={busy === "disconnect"} onClick={disconnect}>Desconectar</Button>}
          </div>
        ) : (
          <p className="text-xs text-slate-500">Solo el dueño del negocio puede conectar o desconectar Mercado Pago.</p>
        )}
      </section>

      <form onSubmit={save} className="space-y-4 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
        <div>
          <h2 className="font-semibold text-slate-900">Envío</h2>
          <p className="text-sm text-slate-600">El asistente suma el envío al total del pedido. Pon 0 si el envío siempre es gratis.</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <label className="block space-y-1 text-sm font-medium text-slate-700">
            Costo de envío
            <div className="relative">
              <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-slate-400">$</span>
              <input className={`${field} pl-7`} inputMode="decimal" value={form.shippingFee} onChange={(e) => setForm({ ...form, shippingFee: e.target.value })} disabled={!editable} placeholder="0" />
            </div>
          </label>
          <label className="block space-y-1 text-sm font-medium text-slate-700">
            Envío gratis desde <span className="font-normal text-slate-400">(opcional)</span>
            <div className="relative">
              <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-slate-400">$</span>
              <input className={`${field} pl-7`} inputMode="decimal" value={form.freeShippingFrom} onChange={(e) => setForm({ ...form, freeShippingFrom: e.target.value })} disabled={!editable} placeholder="Nunca" />
            </div>
          </label>
          <label className="block space-y-1 text-sm font-medium text-slate-700">
            La liga de pago vale
            <select className={field} value={form.paymentLinkHours} onChange={(e) => setForm({ ...form, paymentLinkHours: e.target.value })} disabled={!editable}>
              {[["24", "24 horas"], ["48", "2 días"], ["72", "3 días"], ["168", "1 semana"]].map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
              {!["24", "48", "72", "168"].includes(form.paymentLinkHours) && <option value={form.paymentLinkHours}>{form.paymentLinkHours} horas</option>}
            </select>
          </label>
          <label className="block space-y-1 text-sm font-medium text-slate-700">
            Recordar el pago al cliente
            <select className={field} value={form.paymentReminderHours} onChange={(e) => setForm({ ...form, paymentReminderHours: e.target.value })} disabled={!editable}>
              {[["0", "No recordar"], ["1", "A la hora"], ["3", "A las 3 horas"], ["6", "A las 6 horas"], ["24", "A las 24 horas"]].map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
              {!["0", "1", "3", "6", "24"].includes(form.paymentReminderHours) && <option value={form.paymentReminderHours}>{form.paymentReminderHours} horas</option>}
            </select>
          </label>
        </div>
        <p className="text-xs text-slate-500">
          {fee > 0 ? `Cada pedido paga $${fee.toLocaleString("es-MX")} de envío` : "El envío es gratis"}
          {fee > 0 && free !== null && Number.isFinite(free) ? `, salvo los de $${free.toLocaleString("es-MX")} o más.` : "."}
        </p>
        {errors.length > 0 && <Alert>{errors.join(" ")}</Alert>}
        {editable && <Button type="submit" loading={busy === "save"}>Guardar</Button>}
      </form>

      {settings.hasWhatsApp && (
        <section className="space-y-3 rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
          <div>
            <h2 className="font-semibold text-slate-900">Avisos al cliente por WhatsApp</h2>
            <p className="text-sm text-slate-600">
              Avisamos al cliente cuando su pago se acredita o falla, cuando el pedido sale y cuando se entrega, y le recordamos el pago pendiente. Si el cliente escribió en las últimas 24 horas
              va un mensaje normal; después de ese tiempo WhatsApp solo permite <strong>plantillas aprobadas por Meta</strong>. Sin ellas, esos avisos no llegan.
            </p>
          </div>
          <ul className="divide-y divide-slate-100 text-sm">
            {settings.templates.map((t) => (
              <li key={t.name} className="flex items-center justify-between gap-3 py-1.5">
                <code className="text-slate-700">{t.name}</code>
                {t.status === "approved" ? <Badge tone="green">Aprobada</Badge> : t.status === "pending" ? <Badge tone="amber">En revisión</Badge> : t.status === "rejected" ? <Badge tone="rose">Rechazada</Badge> : t.status ? <Badge tone="slate">{t.status}</Badge> : <Badge tone="slate">Sin crear</Badge>}
              </li>
            ))}
          </ul>
          {editable && settings.templates.some((t) => t.status === null || t.status === "draft") && (
            <Button variant="secondary" loading={busy === "templates"} onClick={createTemplates}>Crear plantillas en WhatsApp</Button>
          )}
        </section>
      )}
    </div>
  );
}
