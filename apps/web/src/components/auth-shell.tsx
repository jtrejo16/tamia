import type { ReactNode } from "react";
import { Icon } from "./visuals";

/**
 * Marco de las pantallas de acceso (login y registro): a la izquierda un panel aurora con avisos que flotan, a la
 * derecha el formulario sobre papel. En celular el panel se vuelve una franja arriba.
 */
export function AuthShell({ title, subtitle, children, footer }: { title: string; subtitle: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="rl grid min-h-dvh bg-paper text-ink lg:grid-cols-[1.05fr_1fr]">
      <aside className="aurora relative flex flex-col justify-between p-6 sm:p-10 lg:sticky lg:top-0 lg:h-dvh lg:p-14">
        <i className="aurora-c" />
        <div className="aurora-grid" />

        <a href="/" className="flex min-h-11 w-fit items-center gap-2.5" aria-label="Jovia, inicio">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white font-display text-xl font-bold text-night">J</span>
          <span className="display text-2xl">Jovia</span>
        </a>

        <div className="mt-10 lg:mt-0">
          <h2 className="display max-w-lg text-4xl sm:text-5xl lg:text-6xl">Atiende, agenda y recuerda mientras tú trabajas</h2>
          <p className="mt-4 max-w-md text-lg leading-relaxed text-white/70">Tu recepcionista con IA, lista para contestar a tus clientes por WhatsApp a cualquier hora.</p>
        </div>

        {/* Avisos que flotan (solo escritorio): dan vida al panel sin competir con el formulario. */}
        <div className="mt-10 hidden gap-3 lg:grid lg:max-w-md" aria-hidden>
          {[
            ["calendar", "text-emerald-300", "Cita nueva", "Laura Méndez · mañana 4:45 pm"],
            ["utensils", "text-amber-300", "Pedido nuevo", "#12 · 3 tacos al pastor · $103"],
            ["bell", "text-sky-300", "Recordatorio enviado", "«Te esperamos mañana a las 4:45 pm»"],
          ].map(([icon, tone, t, d], i) => (
            <div key={t} className="glass float-slow flex items-center gap-4 rounded-2xl p-4" style={{ animationDelay: `${i * -1.6}s`, marginLeft: `${i * 28}px` }}>
              <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/10 ${tone}`}>
                <Icon name={icon as string} className="h-5 w-5" />
              </span>
              <div className="text-sm">
                <p className={`text-xs font-semibold uppercase tracking-wide ${tone}`}>{t}</p>
                <p className="mt-0.5 text-white/85">{d}</p>
              </div>
            </div>
          ))}
        </div>
      </aside>

      <main className="flex items-center justify-center px-5 py-12 sm:px-10">
        <div className="w-full max-w-md">
          <h1 className="display text-3xl sm:text-4xl">{title}</h1>
          <p className="mt-2 text-[15px] leading-relaxed text-ink/70">{subtitle}</p>
          <div className="mt-8">{children}</div>
          {footer && <div className="mt-6 text-center text-sm text-ink/70">{footer}</div>}
        </div>
      </main>
    </div>
  );
}
