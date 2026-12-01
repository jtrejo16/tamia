"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Msg, PhoneShell } from "./restaurant-landing-parts";

export type ScriptLine = { who: "in" | "out"; text: ReactNode };

/** Indicador «escribiendo…» del asistente. */
function Typing({ who }: { who: "in" | "out" }) {
  return (
    <div className={`flex ${who === "out" ? "justify-end" : "justify-start"}`}>
      <span className={`flex gap-1 rounded-2xl px-3.5 py-3 shadow-sm ${who === "out" ? "rounded-tr-sm bg-[#d9fdd3]" : "rounded-tl-sm bg-white"}`} aria-hidden>
        <i className="typing-dot h-1.5 w-1.5 rounded-full bg-ink/50" />
        <i className="typing-dot h-1.5 w-1.5 rounded-full bg-ink/50" />
        <i className="typing-dot h-1.5 w-1.5 rounded-full bg-ink/50" />
      </span>
    </div>
  );
}

/**
 * Celular con una conversacion que se escribe sola, en bucle: llega el mensaje del cliente, el asistente «escribe» y
 * contesta. Con «reducir movimiento» se muestra completa y quieta. El lector de pantalla recibe el texto completo.
 */
export function LiveChat({ initials, name, script }: { initials: string; name: string; script: ScriptLine[] }) {
  const [shown, setShown] = useState(0);
  const [typing, setTyping] = useState<"in" | "out" | null>(null);
  const [still, setStill] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setStill(true);
      setShown(script.length);
      return;
    }
    let cancelled = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const wait = (ms: number) => new Promise<void>((resolve) => timers.push(setTimeout(resolve, ms)));
    (async () => {
      while (!cancelled) {
        setShown(0);
        await wait(900);
        for (let i = 0; i < script.length; i++) {
          if (cancelled) return;
          const line = script[i]!;
          // El asistente «escribe» antes de contestar; el cliente tarda un poco menos.
          setTyping(line.who);
          await wait(line.who === "out" ? 1300 : 700);
          if (cancelled) return;
          setTyping(null);
          setShown(i + 1);
          await wait(450);
        }
        await wait(4200);
      }
    })();
    return () => {
      cancelled = true;
      timers.forEach(clearTimeout);
    };
  }, [script]);

  useEffect(() => {
    box.current?.scrollTo({ top: box.current.scrollHeight, behavior: still ? "auto" : "smooth" });
  }, [shown, typing, still]);

  return (
    <PhoneShell initials={initials} name={name}>
      <div ref={box} className="-my-1 flex h-[26rem] flex-col justify-start gap-2 overflow-hidden py-1" aria-label="Conversación de ejemplo">
        {script.slice(0, shown).map((line, i) => (
          <div key={i} className="rl-pop" style={{ "--d": "0s" } as React.CSSProperties}>
            <Msg who={line.who}>{line.text}</Msg>
          </div>
        ))}
        {typing && <Typing who={typing} />}
      </div>
    </PhoneShell>
  );
}
