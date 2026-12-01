"use client";

import { PLANS } from "@empleado/shared/plans";
import type { CatalogModel, ModelSettings } from "@empleado/llm";
import Link from "next/link";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { api } from "@/lib/client";
import { usePolling } from "@/lib/client";
import { Alert, Badge, Button, Spinner, cx } from "./ui";

type Tier = "economico" | "balanceado" | "premium";
/** Cada nivel de IA es la IA de un plan de venta. */
const TIERS: Array<{ id: Tier; plan: "esencial" | "profesional" | "premium"; label: string }> = [
  { id: "economico", plan: "esencial", label: "Esencial" },
  { id: "balanceado", plan: "profesional", label: "Profesional" },
  { id: "premium", plan: "premium", label: "Premium" },
];

interface Payload {
  ok: true;
  settings: ModelSettings;
  defaults: ModelSettings;
  envMode: "free" | "paid";
  effectiveMode: "free" | "paid";
  hasKey: boolean;
  credits: { total: number; used: number; remaining: number } | null;
  catalog: CatalogModel[];
  catalogFresh: boolean;
}

interface Probe {
  state: "running" | "done";
  works?: boolean;
  toolCall?: boolean;
  ms?: number;
  error?: string | null;
}

const field = "w-full rounded-lg bg-white px-3 py-2 text-sm text-slate-900 ring-1 ring-slate-300 placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-teal-600";
const usd = (v: number, digits = 4) => v.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: digits });
/** Un mensaje de cliente cuesta ~16 mil tokens de entrada y ~525 de salida (medido en las pruebas del asistente). */
const turnCost = (m: Pick<CatalogModel, "promptPerM" | "completionPerM">) => (16_000 * m.promptPerM + 525 * m.completionPerM) / 1e6;
const sameSettings = (a: ModelSettings, b: ModelSettings) => JSON.stringify(a) === JSON.stringify(b);

function Card({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <section className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
      <h2 className="text-base font-semibold text-slate-900">{title}</h2>
      {hint && <p className="mt-1 text-sm text-slate-600">{hint}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

function PriceBadge({ m }: { m: CatalogModel | undefined }) {
  if (!m) return <Badge tone="rose">No está en OpenRouter</Badge>;
  if (m.free) return <Badge tone="green">Gratis</Badge>;
  return (
    <Badge tone="sky">
      ${m.promptPerM} entrada · ${m.completionPerM} salida (por millón)
    </Badge>
  );
}

function ProbeResult({ p }: { p: Probe | undefined }) {
  if (!p) return null;
  if (p.state === "running") return <span className="inline-flex items-center gap-1 text-xs text-slate-600"><Spinner className="h-3 w-3" /> Probando…</span>;
  if (!p.works) return <Badge tone="rose">Falla: {p.error ?? "sin respuesta"}</Badge>;
  return <Badge tone={p.toolCall ? "green" : "amber"}>{`Contesta en ${((p.ms ?? 0) / 1000).toFixed(1)} s${p.toolCall ? " y llama herramientas" : ", pero no llamó la herramienta"}`}</Badge>;
}

/** Cuadro de texto con la lista de modelos del catalogo para elegir (o escribir el identificador). */
function ModelInput({ value, onChange, listId, label }: { value: string; onChange: (v: string) => void; listId: string; label: string }) {
  return <input aria-label={label} list={listId} className={cx(field, "font-mono")} value={value} onChange={(e) => onChange(e.target.value.trim())} spellCheck={false} />;
}

export function OperatorModelsView() {
  const { data, error, loading, reload } = usePolling<Payload>("/api/operator/models", 600_000);
  const [draft, setDraft] = useState<ModelSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ tone: "green" | "rose"; text: string } | null>(null);
  const [probes, setProbes] = useState<Record<string, Probe>>({});
  const [toAdd, setToAdd] = useState("");

  useEffect(() => {
    if (data && !draft) setDraft(data.settings);
  }, [data, draft]);

  const byId = useMemo(() => new Map((data?.catalog ?? []).map((m) => [m.id, m])), [data]);
  const freeChoices = useMemo(() => (data?.catalog ?? []).filter((m) => m.free && m.tools), [data]);
  const toolChoices = useMemo(() => (data?.catalog ?? []).filter((m) => m.tools), [data]);

  if (!data || !draft) return <div className="flex justify-center p-10 text-slate-500">{error ? <Alert>{error.message}</Alert> : loading ? <Spinner /> : null}</div>;

  const dirty = !sameSettings(draft, data.settings);
  const catalogReady = data.catalog.length > 0;

  async function probe(model: string) {
    setProbes((p) => ({ ...p, [model]: { state: "running" } }));
    const res = await api<{ ok: true; works: boolean; toolCall: boolean; ms: number; error: string | null }>("/api/operator/models/test", { method: "POST", body: { model } });
    setProbes((p) => ({
      ...p,
      [model]: res.ok ? { state: "done", works: res.works, toolCall: res.toolCall, ms: res.ms, error: res.error } : { state: "done", works: false, error: res.message },
    }));
  }

  async function probeAll() {
    for (const m of draft!.freeModels) await probe(m);
  }

  async function save() {
    setSaving(true);
    setNotice(null);
    const res = await api<{ ok: true; settings: ModelSettings }>("/api/operator/models", { method: "POST", body: draft });
    setSaving(false);
    if (res.ok) {
      setNotice({ tone: "green", text: "Guardado. El panel usa los modelos nuevos de inmediato y el servicio de mensajes en menos de un minuto." });
      setDraft(res.settings);
      await reload();
    } else {
      setNotice({ tone: "rose", text: res.message });
    }
  }

  const setFree = (list: string[]) => setDraft({ ...draft, freeModels: list });
  const move = (i: number, d: -1 | 1) => {
    const list = [...draft.freeModels];
    const j = i + d;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j]!, list[i]!];
    setFree(list);
  };
  const setPlan = (tier: Tier, key: "model" | "fallback", value: string) => setDraft({ ...draft, plans: { ...draft.plans, [tier]: { ...draft.plans[tier], [key]: value } } });

  const lowCredit = draft.mode === "paid" && data.credits !== null && data.credits.remaining < 1;
  const noCredit = draft.mode === "paid" && data.credits !== null && data.credits.remaining <= 0;
  const effectiveAfter = draft.mode ?? data.envMode;

  return (
    <div className="mx-auto h-full max-w-5xl space-y-4 overflow-y-auto p-4 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <Link href="/operador" className="text-sm font-medium text-teal-700 hover:underline">← Operador</Link>
          <h1 className="mt-1 text-lg font-semibold text-slate-900">Modelos de IA</h1>
          <p className="text-sm text-slate-600">Elige qué modelos usa el asistente. Los cambios aplican a todos los negocios.</p>
        </div>
        <Button className="px-4" disabled={!dirty} loading={saving} onClick={() => void save()}>Guardar cambios</Button>
      </div>

      {notice && <Alert tone={notice.tone}>{notice.text}</Alert>}
      {!data.hasKey && <Alert tone="amber">El servidor no tiene OPENROUTER_API_KEY: sin ella no hay IA ni catálogo de modelos.</Alert>}
      {data.hasKey && !catalogReady && <Alert tone="amber">No se pudo leer el catálogo de OpenRouter. Puedes escribir los identificadores a mano (proveedor/modelo), pero no se verifican ni se ven los precios.</Alert>}

      {/* ---- modo */}
      <Card
        title="Modo de la IA"
        hint={
          <>
            Ahora mismo el asistente usa modelos <b>{data.effectiveMode === "free" ? "gratuitos" : "de pago"}</b>.
            {data.credits ? <> Saldo en OpenRouter: <b>{usd(data.credits.remaining, 2)}</b> (comprado {usd(data.credits.total, 2)}, usado {usd(data.credits.used, 4)}).</> : <> No se pudo consultar el saldo de OpenRouter.</>}
          </>
        }
      >
        <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Modo de la IA">
          {([
            [null, "El del servidor", `Lo que diga la variable LLM_MODE (hoy: ${data.envMode === "free" ? "gratuito" : "de pago"}).`],
            ["free", "Gratuito (pruebas)", "Usa la lista de modelos gratuitos de abajo, en orden. Sin costo, pero se caen y tienen topes."],
            ["paid", "De pago", "Usa el modelo de cada plan. Estable y con costo por mensaje; necesita saldo en OpenRouter."],
          ] as const).map(([value, title, text]) => (
            <label key={String(value)} className={cx("flex cursor-pointer gap-3 rounded-xl p-3 ring-1", draft.mode === value ? "bg-teal-50 ring-2 ring-teal-600" : "bg-white ring-slate-300 hover:bg-slate-50")}>
              <input type="radio" name="mode" className="mt-1" checked={draft.mode === value} onChange={() => setDraft({ ...draft, mode: value })} />
              <span>
                <span className="block text-sm font-semibold text-slate-900">{title}</span>
                <span className="block text-xs leading-snug text-slate-600">{text}</span>
              </span>
            </label>
          ))}
        </div>
        {noCredit && <Alert tone="rose" className="mt-3">La cuenta de OpenRouter no tiene saldo: con los modelos de pago el asistente fallará (error 402) y escalará a una persona. Carga saldo en openrouter.ai/settings/credits antes de activar este modo.</Alert>}
        {lowCredit && !noCredit && <Alert tone="amber" className="mt-3">Queda menos de 1 dólar de saldo en OpenRouter. Con los modelos de pago se acabará pronto.</Alert>}
        {dirty && effectiveAfter !== data.effectiveMode && <p className="mt-3 text-xs text-slate-600">Al guardar, el asistente pasará a modelos {effectiveAfter === "free" ? "gratuitos" : "de pago"}.</p>}
      </Card>

      {/* ---- modelos gratuitos */}
      <Card
        title="Modelos gratuitos, en orden"
        hint="Si el primero falla (límite, caído, tarda más de 30 s), el sistema prueba el siguiente, y así hasta el final. Pon primero el que mejor conteste hoy."
      >
        <ol className="space-y-2">
          {draft.freeModels.map((id, i) => {
            const m = byId.get(id);
            return (
              <li key={id} className="rounded-xl bg-slate-50 p-3 ring-1 ring-slate-200">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-800 text-xs font-semibold text-white">{i + 1}</span>
                  <div className="min-w-[14rem] flex-1">
                    <ModelInput label={`Modelo gratuito ${i + 1}`} listId="free-models" value={id} onChange={(v) => setFree(draft.freeModels.map((x, k) => (k === i ? v : x)))} />
                  </div>
                  <div className="flex gap-1">
                    <Button variant="secondary" className="px-2.5 py-1.5" aria-label="Subir" disabled={i === 0} onClick={() => move(i, -1)}>↑</Button>
                    <Button variant="secondary" className="px-2.5 py-1.5" aria-label="Bajar" disabled={i === draft.freeModels.length - 1} onClick={() => move(i, 1)}>↓</Button>
                    <Button variant="secondary" className="px-2.5 py-1.5" onClick={() => void probe(id)}>Probar</Button>
                    <Button variant="danger" className="px-2.5 py-1.5" aria-label="Quitar" disabled={draft.freeModels.length <= 1} onClick={() => setFree(draft.freeModels.filter((_, k) => k !== i))}>Quitar</Button>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2 pl-8">
                  {catalogReady && <PriceBadge m={m} />}
                  {catalogReady && m && !m.free && <Badge tone="amber">Cobra: no es gratuito</Badge>}
                  {catalogReady && m && !m.tools && <Badge tone="rose">No llama herramientas</Badge>}
                  <ProbeResult p={probes[id]} />
                </div>
              </li>
            );
          })}
        </ol>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <select aria-label="Agregar un modelo gratuito" className={cx(field, "max-w-md")} value={toAdd} onChange={(e) => setToAdd(e.target.value)}>
            <option value="">Agregar un modelo gratuito del catálogo…</option>
            {freeChoices.filter((m) => !draft.freeModels.includes(m.id)).map((m) => <option key={m.id} value={m.id}>{m.name} ({m.id})</option>)}
          </select>
          <Button variant="secondary" disabled={!toAdd || draft.freeModels.length >= 8} onClick={() => { setFree([...draft.freeModels, toAdd]); setToAdd(""); }}>Agregar</Button>
          <Button variant="secondary" onClick={() => void probeAll()}>Probar toda la lista</Button>
          <Button variant="secondary" onClick={() => setFree([...data.defaults.freeModels])}>Valores de fábrica</Button>
        </div>
        <p className="mt-2 text-xs text-slate-600">Máximo 8. «Probar» manda una pregunta chica que exige llamar una herramienta, igual que el asistente.</p>
      </Card>

      {/* ---- planes */}
      <Card
        title="Modelos de pago por plan"
        hint="Cada plan usa un modelo principal y otro de respaldo (si el principal falla). El costo estimado supone un mensaje típico de cliente: unos 16 mil tokens de entrada y 500 de salida."
      >
        <div className="space-y-3">
          {TIERS.map(({ id: tier, plan, label }) => {
            const p = draft.plans[tier];
            const main = byId.get(p.model);
            const back = byId.get(p.fallback);
            return (
              <div key={tier} className="rounded-xl bg-slate-50 p-4 ring-1 ring-slate-200">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-sm font-semibold text-slate-900">Plan {label}</h3>
                  <span className="text-xs text-slate-600">${PLANS[plan].priceMxn.toLocaleString("es-MX")} MXN al mes</span>
                </div>
                <div className="mt-3 grid gap-3 md:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Modelo principal</label>
                    <ModelInput label={`Modelo principal del plan ${label}`} listId="paid-models" value={p.model} onChange={(v) => setPlan(tier, "model", v)} />
                    <div className="mt-1.5 flex flex-wrap items-center gap-2">
                      {catalogReady && <PriceBadge m={main} />}
                      {main && !main.free && <Badge tone="slate">≈ {usd(turnCost(main), 4)} por mensaje · ≈ {usd(turnCost(main) * 1800, 2)} con 1,800 mensajes al mes</Badge>}
                      {catalogReady && main && !main.tools && <Badge tone="rose">No llama herramientas</Badge>}
                    </div>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Modelo de respaldo</label>
                    <ModelInput label={`Modelo de respaldo del plan ${label}`} listId="paid-models" value={p.fallback} onChange={(v) => setPlan(tier, "fallback", v)} />
                    <div className="mt-1.5 flex flex-wrap items-center gap-2">
                      {catalogReady && <PriceBadge m={back} />}
                      {back && !back.free && <Badge tone="slate">≈ {usd(turnCost(back), 4)} por mensaje</Badge>}
                    </div>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button variant="secondary" className="px-3 py-1.5" onClick={() => void probe(p.model)}>Probar principal</Button>
                  <ProbeResult p={probes[p.model]} />
                  <Button variant="secondary" className="px-3 py-1.5" onClick={() => setDraft({ ...draft, plans: { ...draft.plans, [tier]: data.defaults.plans[tier] } })}>Valores de fábrica</Button>
                </div>
              </div>
            );
          })}
        </div>
        <p className="mt-3 text-xs text-slate-600">
          Precios por millón de tokens, tomados de OpenRouter. Para comparar y ver todos los modelos:{" "}
          <a className="font-medium text-teal-700 hover:underline" href="https://openrouter.ai/models" target="_blank" rel="noreferrer">openrouter.ai/models</a>.
          Cada negocio sigue eligiendo su nivel en Ajustes; aquí decides qué modelo hay detrás de cada nivel.
        </p>
      </Card>

      <datalist id="free-models">{freeChoices.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</datalist>
      <datalist id="paid-models">{toolChoices.map((m) => <option key={m.id} value={m.id}>{m.name}{m.free ? " (gratis)" : ` · $${m.promptPerM}/$${m.completionPerM}`}</option>)}</datalist>
    </div>
  );
}
