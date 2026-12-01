"use client";

import { useEffect, useRef, useState } from "react";

type PersonaId = "estetica" | "clinica" | "taqueria" | "taller";
type Turn = { role: "user" | "assistant"; content: string };

const PERSONAS: Array<{ id: PersonaId; tab: string; name: string; initials: string; greeting: string; chips: string[] }> = [
  {
    id: "estetica",
    tab: "Estética",
    name: "Estética Luna",
    initials: "EL",
    greeting: "¡Hola! Soy la asistente virtual de Estética Luna. ¿En qué te ayudo?",
    chips: ["¿Cuánto cuesta un corte y peinado?", "Quiero cita para mañana por la tarde", "¿Abren los domingos?"],
  },
  {
    id: "clinica",
    tab: "Clínica dental",
    name: "Clínica Dental Sonrisa",
    initials: "CS",
    greeting: "¡Hola! Soy la asistente virtual de Clínica Dental Sonrisa. ¿Te ayudo con una cita?",
    chips: ["¿Cuánto cuesta una limpieza?", "Quiero agendar una valoración", "Me duele mucho una muela"],
  },
  {
    id: "taqueria",
    tab: "Taquería",
    name: "Taquería Don Pepe",
    initials: "DP",
    greeting: "¡Buenas! Soy la asistente virtual de Taquería Don Pepe. ¿Qué se te antoja hoy?",
    chips: ["Quiero 3 de pastor y una horchata", "¿Mandan a domicilio a Jardines?", "¿A qué hora cierran?"],
  },
  {
    id: "taller",
    tab: "Taller",
    name: "Taller Hernández",
    initials: "TH",
    greeting: "¡Hola! Soy la asistente virtual del Taller Hernández. ¿Qué le pasa a tu auto?",
    chips: ["¿Cuánto cuesta una afinación?", "Mi coche hace ruido al frenar", "Quiero una cita el sábado"],
  },
];

const MAX_TURNS = 8;

/**
 * Probador de Jovia para visitantes: una conversacion real con la IA (modelos gratuitos), contra un negocio inventado.
 * Nada se guarda y nada se agenda; el servidor pone los topes (por IP y globales).
 */
export function DemoTester({ signupHref }: { signupHref: string }) {
  const [persona, setPersona] = useState<PersonaId>("estetica");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [full, setFull] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const current = PERSONAS.find((p) => p.id === persona)!;
  const used = turns.filter((t) => t.role === "user").length;

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [turns, busy]);

  function pick(id: PersonaId) {
    if (busy) return;
    setPersona(id);
    setTurns([]);
    setError(null);
    setFull(false);
    setText("");
  }

  async function send(raw: string) {
    const content = raw.trim();
    if (!content || busy || full) return;
    const next: Turn[] = [...turns, { role: "user", content }];
    setTurns(next);
    setText("");
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/demo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ persona, messages: next }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; reply?: string; message?: string; error?: string };
      if (data.ok && data.reply) {
        setTurns([...next, { role: "assistant", content: data.reply }]);
      } else {
        setError(data.message ?? "No pude responder. Intenta de nuevo.");
        if (data.error === "demo_limit") setFull(true);
      }
    } catch {
      setError("No hay conexión con el servidor. Intenta de nuevo.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="glass rounded-[2rem] p-3 shadow-[0_40px_90px_-40px_rgb(0_0_0/0.7)] sm:p-4">
      <div role="tablist" aria-label="Negocio de ejemplo" className="flex flex-wrap gap-2 p-1">
        {PERSONAS.map((p) => (
          <button
            key={p.id}
            role="tab"
            aria-selected={p.id === persona}
            onClick={() => pick(p.id)}
            className={`min-h-11 rounded-full px-4 text-sm font-semibold transition duration-150 ease-out active:scale-[0.97] ${
              p.id === persona ? "bg-white text-night" : "text-white/80 hover:bg-white/10"
            }`}
          >
            {p.tab}
          </button>
        ))}
      </div>

      <div className="mt-3 overflow-hidden rounded-3xl bg-white text-ink">
        <div className="flex items-center gap-3 bg-[#075e54] px-4 py-3 text-white">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-teal-950 text-sm font-semibold text-white">{current.initials}</span>
          <div className="leading-tight">
            <p className="text-sm font-semibold">{current.name}</p>
            <p className="text-xs text-teal-100">asistente virtual · demostración</p>
          </div>
        </div>

        <div ref={scroller} role="log" aria-live="polite" aria-label="Conversación de la demostración" className="h-[22rem] space-y-2 overflow-y-auto bg-[#efeae2] px-3 py-4 sm:h-[26rem]">
          <Bubble who="out">{current.greeting}</Bubble>
          {turns.map((t, i) => (
            <Bubble key={i} who={t.role === "user" ? "in" : "out"}>
              {t.content}
            </Bubble>
          ))}
          {busy && (
            <div className="flex flex-col items-end gap-1.5" aria-label="El asistente está escribiendo">
              <span className="flex gap-1 rounded-2xl rounded-tr-sm bg-[#d9fdd3] px-3.5 py-3 shadow-sm">
                <i className="typing-dot h-1.5 w-1.5 rounded-full bg-ink/50" />
                <i className="typing-dot h-1.5 w-1.5 rounded-full bg-ink/50" />
                <i className="typing-dot h-1.5 w-1.5 rounded-full bg-ink/50" />
              </span>
              <span className="pr-1 text-xs text-ink/75">La demo usa IA gratuita: puede tardar hasta un minuto.</span>
            </div>
          )}
        </div>

        {error && (
          <p role="alert" className="border-t border-ink/10 bg-chili/10 px-4 py-2.5 text-[13px] text-orange-950">
            {error}
            {full && (
              <>
                {" "}
                <a className="font-semibold underline" href={signupHref}>
                  Crear mi cuenta gratis
                </a>
              </>
            )}
          </p>
        )}

        <div className="border-t border-ink/10 bg-white p-3">
          {turns.length === 0 && (
            <div className="mb-3 flex flex-wrap gap-2">
              {current.chips.map((c) => (
                <button
                  key={c}
                  onClick={() => send(c)}
                  disabled={busy}
                  className="min-h-11 rounded-full bg-teal-50 px-3.5 text-left text-[13px] font-medium text-teal-900 ring-1 ring-teal-700/25 transition duration-150 ease-out hover:bg-teal-100 active:scale-[0.97] disabled:opacity-50"
                >
                  {c}
                </button>
              ))}
            </div>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void send(text);
            }}
            className="flex items-center gap-2"
          >
            <label className="sr-only" htmlFor="demo-input">
              Escribe un mensaje al asistente
            </label>
            <input
              id="demo-input"
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={280}
              disabled={busy || full}
              placeholder={full ? "Llegaste al límite de la demostración" : "Escribe como lo haría un cliente…"}
              className="min-h-12 flex-1 rounded-full bg-paper-2 px-4 text-[15px] text-ink outline-none ring-1 ring-ink/10 placeholder:text-ink/75 focus:ring-2 focus:ring-teal-600 disabled:opacity-60"
              autoComplete="off"
            />
            <button
              type="submit"
              disabled={busy || full || !text.trim()}
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-teal-700 text-white transition duration-150 ease-out hover:bg-teal-800 active:scale-[0.97] disabled:opacity-40"
              aria-label="Enviar mensaje"
            >
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M5 12h14M13 6l6 6-6 6" />
              </svg>
            </button>
          </form>
          <p className="mt-2 px-1 text-xs text-ink/75">
            Demostración con un negocio inventado: no se agenda nada real. No escribas datos personales. {Math.max(0, MAX_TURNS - used)} mensajes restantes.
          </p>
        </div>
      </div>
    </div>
  );
}

function Bubble({ who, children }: { who: "in" | "out"; children: React.ReactNode }) {
  return (
    <div className={`flex ${who === "out" ? "justify-end" : "justify-start"}`}>
      <p className={`max-w-[88%] whitespace-pre-wrap rounded-2xl text-ink px-3 py-2 text-[14px] leading-snug shadow-sm ${who === "out" ? "rounded-tr-sm bg-[#d9fdd3]" : "rounded-tl-sm bg-white"}`}>{children}</p>
    </div>
  );
}
