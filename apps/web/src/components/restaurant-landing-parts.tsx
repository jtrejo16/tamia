import type { ReactNode } from "react";

/**
 * Piezas de la portada «Para restaurantes». Son partes reales de la interfaz de Jovia (tablero, aforo, zonas,
 * conversacion) dibujadas con datos de ejemplo, no ilustraciones genericas. Todo es servidor: sin JavaScript.
 */

export const money = (n: number) => `$${n.toLocaleString("es-MX")}`;

/* ------------------------------------------------------------------ marco de aplicacion */

export function AppFrame({ title, children, className = "" }: { title: string; children: ReactNode; className?: string }) {
  return (
    <div className={`overflow-hidden rounded-2xl bg-white shadow-[0_30px_60px_-30px_rgb(11_59_56/0.45)] ring-1 ring-ink/10 ${className}`}>
      <div className="flex items-center gap-2 border-b border-ink/10 bg-paper-2 px-4 py-2.5">
        <span className="h-2.5 w-2.5 rounded-full bg-ink/15" />
        <span className="h-2.5 w-2.5 rounded-full bg-ink/15" />
        <span className="h-2.5 w-2.5 rounded-full bg-ink/15" />
        <span className="ml-3 truncate text-xs font-medium text-ink/75">{title}</span>
      </div>
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------ conversacion */

export function Msg({ who, children }: { who: "in" | "out"; children: ReactNode }) {
  return (
    <div className={`flex ${who === "out" ? "justify-end" : "justify-start"}`}>
      <p className={`max-w-[86%] rounded-2xl text-ink px-3 py-2 text-[13px] leading-snug shadow-sm ${who === "out" ? "rounded-tr-sm bg-[#d9fdd3]" : "rounded-tl-sm bg-white"}`}>{children}</p>
    </div>
  );
}

/** Celular con una conversacion de WhatsApp: el negocio de ejemplo y los mensajes los pone cada portada. */
export function PhoneShell({ initials, name, children }: { initials: string; name: string; children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-[330px] rounded-[2.4rem] bg-ink p-2.5 shadow-[0_40px_70px_-30px_rgb(27_26_23/0.6)]">
      <div className="overflow-hidden rounded-[1.9rem] bg-white">
        <div className="flex items-center gap-3 bg-[#075e54] px-4 py-3 text-white">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-teal-950 text-sm font-semibold text-white">{initials}</span>
          <div className="leading-tight">
            <p className="text-sm font-semibold">{name}</p>
            <p className="text-xs text-teal-100">asistente virtual · en línea</p>
          </div>
        </div>
        <div className="space-y-2 bg-[#efeae2] text-ink px-3 py-4">{children}</div>
      </div>
    </div>
  );
}

export function PhoneChat() {
  return (
    <PhoneShell initials="DP" name="Taquería Don Pepe">
      <Msg who="in">Hola, quiero 3 de pastor y una horchata grande, para recoger</Msg>
      <Msg who="out">
        Te confirmo: <b>3 tacos al pastor</b> ($66) y <b>1 horchata grande</b> ($37). Total <b>$103</b>, pagas al recoger. ¿Tu nombre?
      </Msg>
      <Msg who="in">Laura</Msg>
      <Msg who="out">Gracias, Laura. Estará listo en unos 20 minutos. ¿Lo confirmo así?</Msg>
      <Msg who="in">Sí</Msg>
      <Msg who="out">
        ¡Listo! Tu <b>pedido #12</b> quedó. Te aviso cuando esté para recoger.
      </Msg>
    </PhoneShell>
  );
}

/* ------------------------------------------------------------------ botones, encabezado y pie compartidos */

const BTN = "transition duration-150 ease-out active:scale-[0.97] focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2";
/** Un solo par de botones: principal y secundario, siempre de la misma altura (44 px o mas). */
export const PRIMARY = `${BTN} inline-flex min-h-12 items-center justify-center rounded-xl bg-teal-700 px-6 py-3 text-base font-semibold text-white shadow-sm hover:-translate-y-px hover:bg-teal-800 focus-visible:ring-teal-600`;
export const GHOST = `${BTN} inline-flex min-h-12 items-center justify-center rounded-xl px-5 py-3 text-base font-semibold text-ink ring-1 ring-ink/25 hover:bg-ink/5 focus-visible:ring-ink`;
export const SMALL = `${BTN} inline-flex min-h-11 items-center justify-center rounded-lg bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-800 focus-visible:ring-teal-600`;

export const SMALL_LIGHT = `${BTN} inline-flex min-h-11 items-center justify-center rounded-lg bg-white px-4 text-sm font-semibold text-night hover:-translate-y-px hover:bg-teal-50 focus-visible:ring-white`;

export function LandingHeader({ homeHref, badge, nav, login, signup, dark = false }: { homeHref: string; badge?: string; nav: Array<[string, string]>; login: string; signup: string; dark?: boolean }) {
  return (
    <header className={`sticky top-0 z-30 border-b backdrop-blur-xl ${dark ? "border-white/10 bg-night/85 text-white" : "border-ink/10 bg-paper/90"}`}>
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5 sm:px-6">
        <a href={homeHref} className="flex min-h-11 items-center gap-2.5" aria-label="Jovia, inicio">
          {/* Logotipo de la marca: sus letras son grises claras, pensadas para fondo oscuro. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/jovia-logo.png" alt="Jovia" width={760} height={267} className="h-9 w-auto" />
          {badge && <span className={`hidden rounded-full px-2 py-0.5 text-xs font-semibold sm:inline ${dark ? "bg-white/15 text-white" : "bg-chili/10 text-orange-900"}`}>{badge}</span>}
        </a>
        <nav aria-label="Secciones" className={`hidden items-center gap-6 whitespace-nowrap text-sm font-medium lg:flex xl:gap-7 ${dark ? "text-white/75" : "text-ink/70"}`}>
          {nav.map(([href, label]) => (
            <a key={href} href={href} className={`relative inline-flex min-h-11 items-center after:absolute after:inset-x-0 after:bottom-2 after:h-px after:origin-left after:scale-x-0 after:transition-transform after:duration-200 hover:after:scale-x-100 ${dark ? "after:bg-white hover:text-white" : "after:bg-ink hover:text-ink"}`}>
              {label}
            </a>
          ))}
        </nav>
        <div className="flex items-center gap-1 sm:gap-3">
          <a href={login} className={`inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-medium ${dark ? "text-white/80 hover:bg-white/10" : "text-ink/75 hover:bg-ink/5"}`}>
            Iniciar sesión
          </a>
          <a href={signup} className={dark ? SMALL_LIGHT : SMALL}>
            Probar gratis
          </a>
        </div>
      </div>
    </header>
  );
}

export function LandingFooter({ links }: { links: Array<[string, string]> }) {
  return (
    <footer className="border-t border-white/10 bg-night text-white">
      <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-2 px-5 py-6 text-sm text-white/75 sm:flex-row sm:px-6">
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/jovia-logo.png" alt="Jovia" width={760} height={267} className="h-7 w-auto" />
          <span>© {new Date().getFullYear()} · México</span>
        </div>
        <nav aria-label="Pie de página" className="flex flex-wrap justify-center gap-x-5">
          {links.map(([href, label]) => (
            <a key={href} className="inline-flex min-h-11 items-center hover:text-white" href={href}>
              {label}
            </a>
          ))}
        </nav>
      </div>
    </footer>
  );
}

/** Pregunta frecuente desplegable. */
export function Faq({ items }: { items: Array<[string, string]> }) {
  return (
    <div className="divide-y divide-ink/10 rounded-3xl bg-white ring-1 ring-ink/10">
      {items.map(([q, a]) => (
        <details key={q} className="group px-5 sm:px-6 [&_summary::-webkit-details-marker]:hidden">
          <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-3 text-[15px] font-semibold">
            {q}
            <span aria-hidden className="shrink-0 text-2xl leading-none text-chili transition-transform duration-200 ease-out group-open:rotate-45">+</span>
          </summary>
          <p className="pb-4 text-[15px] leading-relaxed text-ink/75">{a}</p>
        </details>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ tablero */

export type BoardCard = { who: string; what: string; meta: string; tag?: string };

function Card({ c }: { c: BoardCard }) {
  return (
    <div className="rounded-xl bg-white p-3 text-[13px] shadow-sm ring-1 ring-ink/10">
      <div className="flex items-center justify-between gap-2">
        <p className="font-semibold text-ink">{c.who}</p>
        {c.tag && <span className="rounded-full bg-paper-2 px-2 py-0.5 text-[10.5px] font-semibold text-ink/75">{c.tag}</span>}
      </div>
      <p className="mt-1 text-ink/80">{c.what}</p>
      <p className="mt-0.5 text-xs text-ink/75">{c.meta}</p>
    </div>
  );
}

export function Column({ title, tone, count, cards, pulse = false }: { title: string; tone: string; count: number; cards: BoardCard[]; pulse?: boolean }) {
  return (
    <div className={`rounded-xl p-2.5 ${tone}`}>
      <div className="mb-2 flex items-center justify-between px-1">
        <p className="text-xs font-semibold uppercase tracking-wide text-ink/70">{title}</p>
        <span className={`flex h-5 min-w-5 items-center justify-center rounded-full bg-ink px-1.5 text-xs font-semibold text-white ${pulse ? "rl-pulse" : ""}`}>{count}</span>
      </div>
      <div className="space-y-2">
        {cards.map((c) => (
          <Card key={c.who} c={c} />
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ fragmentos de las funciones */

export function AforoMeter({ label, used, capacity }: { label: string; used: number; capacity: number }) {
  const pct = Math.round((used / capacity) * 100);
  return (
    <div>
      <div className="flex items-baseline justify-between text-[13px]">
        <span className="font-medium text-ink">{label}</span>
        <span className="tabular-nums text-ink/75">
          {used} de {capacity} lugares
        </span>
      </div>
      <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-ink/10" role="img" aria-label={`${pct} por ciento del aforo`}>
        <div className={`h-full rounded-full ${pct >= 85 ? "bg-chili" : "bg-teal-600"}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function Slots({ slots }: { slots: Array<[string, boolean]> }) {
  return (
    <div className="flex flex-wrap gap-2">
      {slots.map(([t, ok]) => (
        <span key={t} className={`rounded-lg px-3 py-1.5 text-[13px] font-semibold tabular-nums ${ok ? "bg-teal-50 text-teal-900 ring-1 ring-teal-700/30" : "bg-ink/5 text-ink/75 line-through decoration-ink/40"}`}>
          {t}
        </span>
      ))}
    </div>
  );
}

export function ZonesTable({ rows }: { rows: Array<[string, string, string]> }) {
  return (
    <div className="divide-y divide-ink/10 rounded-xl bg-white text-[13px] ring-1 ring-ink/10">
      <div className="grid grid-cols-[1fr_auto_auto] gap-4 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-ink/75">
        <span>Colonia</span>
        <span>Envío</span>
        <span>Mínimo</span>
      </div>
      {rows.map(([z, fee, min]) => (
        <div key={z} className="grid grid-cols-[1fr_auto_auto] gap-4 px-3 py-2">
          <span className="font-medium text-ink">{z}</span>
          <span className="tabular-nums text-ink/80">{fee}</span>
          <span className="tabular-nums text-ink/75">{min}</span>
        </div>
      ))}
    </div>
  );
}

export function MenuLine({ name, note, price, soldOut = false }: { name: string; note: string; price: string; soldOut?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-3 py-2">
      <div className="min-w-0">
        <p className={`text-[14px] font-semibold ${soldOut ? "text-ink/60 line-through" : "text-ink"}`}>{name}</p>
        <p className="text-xs text-ink/75">{note}</p>
      </div>
      {soldOut ? (
        <span className="shrink-0 rounded-full bg-chili/10 px-2 py-0.5 text-xs font-semibold text-orange-900">Agotado</span>
      ) : (
        <span className="shrink-0 text-[14px] font-semibold tabular-nums text-ink">{price}</span>
      )}
    </div>
  );
}

export function Alert({ title, text }: { title: string; text: string }) {
  return (
    <div className="flex gap-3 rounded-xl bg-chili/[0.07] p-3.5 ring-1 ring-chili/25">
      <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-chili text-sm font-bold text-white" aria-hidden>
        !
      </span>
      <div className="text-[13px] leading-snug">
        <p className="font-semibold text-ink">{title}</p>
        <p className="mt-0.5 text-ink/70">{text}</p>
      </div>
    </div>
  );
}

export function CallCard() {
  return (
    <div className="rounded-xl bg-ink p-4 text-white">
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-teal-200">
        <span className="rl-pulse h-2 w-2 rounded-full bg-chili" aria-hidden /> Llamada entrante
      </div>
      <p className="mt-2 text-[15px] leading-snug">«Buenas noches, taquería Don Pepe. ¿Quiere pedir para recoger o reservar mesa?»</p>
      <div className="mt-3 flex gap-1" aria-hidden>
        {Array.from({ length: 22 }).map((_, i) => (
          <span key={i} className="w-1 rounded-full bg-teal-300/80" style={{ height: `${6 + ((i * 7) % 15)}px` }} />
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ iconos y marcas */

export function Tick({ light = false }: { light?: boolean }) {
  return (
    <svg className={`mt-0.5 h-4 w-4 shrink-0 ${light ? "text-teal-300" : "text-teal-600"}`} viewBox="0 0 20 20" fill="currentColor" aria-hidden>
      <path fillRule="evenodd" d="M16.7 5.3a1 1 0 0 1 0 1.4l-7.5 7.5a1 1 0 0 1-1.4 0L3.3 9.7a1 1 0 1 1 1.4-1.4l3.8 3.8 6.8-6.8a1 1 0 0 1 1.4 0Z" clipRule="evenodd" />
    </svg>
  );
}

export function Cross() {
  return (
    <svg className="mt-0.5 h-4 w-4 shrink-0 text-chili" viewBox="0 0 20 20" fill="currentColor" aria-hidden>
      <path d="M5.3 5.3a1 1 0 0 1 1.4 0L10 8.6l3.3-3.3a1 1 0 1 1 1.4 1.4L11.4 10l3.3 3.3a1 1 0 0 1-1.4 1.4L10 11.4l-3.3 3.3a1 1 0 0 1-1.4-1.4L8.6 10 5.3 6.7a1 1 0 0 1 0-1.4Z" />
    </svg>
  );
}

