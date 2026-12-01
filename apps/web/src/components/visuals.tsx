import type { ReactNode } from "react";

/**
 * Ilustraciones de las portadas: vectores propios (sin fotos de stock), pensados para fondos oscuros con aurora.
 * Todo es servidor y se anima solo con transform/opacity desde globals.css.
 */

const stroke = { fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round", strokeLinejoin: "round", viewBox: "0 0 24 24", "aria-hidden": true } as const;

const ICONS: Record<string, ReactNode> = {
  chat: <path d="M21 12a8 8 0 0 1-11.8 7L4 20l1.1-4.6A8 8 0 1 1 21 12Z" />,
  calendar: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="3" />
      <path d="M16 3v4M8 3v4M3 10h18M9 15l2 2 4-4" />
    </>
  ),
  bell: <path d="M6 8a6 6 0 1 1 12 0c0 7 3 8 3 8H3s3-1 3-8ZM10.3 20a2 2 0 0 0 3.4 0" />,
  phone: <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2Z" />,
  shield: (
    <>
      <path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6l-8-3Z" />
      <path d="m9 12 2 2 4-4" />
    </>
  ),
  chart: <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />,
  scissors: (
    <>
      <circle cx="6" cy="6" r="3" />
      <circle cx="6" cy="18" r="3" />
      <path d="M20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12" />
    </>
  ),
  tooth: <path d="M7 3c-2.5 0-4 2-4 4.5 0 2 1 3.5 1.5 5.5.6 2.5.5 8 2.5 8 1.6 0 1.5-4 3-4h2c1.5 0 1.4 4 3 4 2 0 1.9-5.5 2.5-8 .5-2 1.5-3.5 1.5-5.5C21 5 19.5 3 17 3c-2 0-3 1-5 1S9 3 7 3Z" />,
  paw: (
    <>
      <circle cx="6" cy="11" r="2" />
      <circle cx="10" cy="6" r="2" />
      <circle cx="15" cy="6" r="2" />
      <circle cx="19" cy="11" r="2" />
      <path d="M8 18c0-3 2-5 4-5s4 2 4 5c0 2-2 2.5-4 2.5S8 20 8 18Z" />
    </>
  ),
  dumbbell: <path d="M6 7v10M3 9v6M18 7v10M21 9v6M6 12h12" />,
  wrench: <path d="M14.7 6.3a4 4 0 0 0 5 5L21 13l-8 8a2.8 2.8 0 0 1-4-4l8-8-1.3-1.3a4 4 0 0 1-1-1.4ZM7 17l.01 0" />,
  briefcase: (
    <>
      <rect x="3" y="7" width="18" height="13" rx="2" />
      <path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 13h18" />
    </>
  ),
  book: <path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2V5ZM4 19a2 2 0 0 0 2 2h13" />,
  utensils: <path d="M6 3v8a2 2 0 0 0 2 2v8M10 3v8M6 7h4M17 3c-2 1-3 4-3 7 0 2 1 3 3 3v8" />,
  spark: <path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M18 6l-2.5 2.5M8.5 15.5 6 18" />,
};

export function Icon({ name, className = "h-5 w-5" }: { name: keyof typeof ICONS | string; className?: string }) {
  return (
    <svg className={className} {...stroke}>
      {ICONS[name] ?? ICONS.spark}
    </svg>
  );
}

/** Mosaico del giro: icono sobre un cuadro con degradado propio. */
export function IndustryChip({ icon, label, tone }: { icon: string; label: string; tone: string }) {
  return (
    <span className="flex shrink-0 items-center gap-3 rounded-full border border-white/10 bg-white/[0.06] py-2 pl-2 pr-5 text-[15px] font-medium text-white/90">
      <span className={`flex h-10 w-10 items-center justify-center rounded-full text-white ${tone}`}>
        <Icon name={icon} />
      </span>
      {label}
    </span>
  );
}

/** Franja que se desplaza sin parar (se detiene al pasar el cursor y con «reducir movimiento»). */
export function Marquee({ children }: { children: ReactNode }) {
  return (
    <div className="marquee group relative flex overflow-hidden [mask-image:linear-gradient(90deg,transparent,#000_8%,#000_92%,transparent)]" aria-label="Giros que atiende Jovia">
      <div className="marquee-track flex shrink-0 items-center gap-4 pr-4">{children}</div>
      <div className="marquee-track flex shrink-0 items-center gap-4 pr-4" aria-hidden>
        {children}
      </div>
    </div>
  );
}

/**
 * Orbita de canales alrededor del celular: tres anillos concentricos que giran despacio y nodos con los iconos de
 * lo que Jovia hace. Es decoracion: va detras del celular y no recibe clics.
 */
export function OrbitArt() {
  const nodes: Array<[string, number, string]> = [
    ["chat", 0, "bg-emerald-400/90"],
    ["calendar", 72, "bg-teal-400/90"],
    ["bell", 144, "bg-amber-300/90 !text-amber-950"],
    ["phone", 216, "bg-sky-400/90"],
    ["shield", 288, "bg-emerald-300/90 !text-emerald-950"],
  ];
  return (
    <div className="pointer-events-none absolute left-1/2 top-1/2 -z-10 aspect-square w-[min(150vw,860px)] -translate-x-1/2 -translate-y-1/2" aria-hidden>
      <div className="absolute inset-0 rounded-full border border-white/10" />
      <div className="absolute inset-[12%] rounded-full border border-white/10" />
      <div className="absolute inset-[26%] rounded-full border border-dashed border-white/15" />
      <div className="orbit absolute inset-[12%]">
        {nodes.map(([icon, deg, tone]) => (
          <span key={icon} className="absolute inset-0" style={{ transform: `rotate(${deg}deg)` }}>
            <span className="absolute left-1/2 top-0 -translate-x-1/2 -translate-y-1/2">
              <span className={`orbit-node flex h-11 w-11 items-center justify-center rounded-2xl text-night shadow-lg ring-1 ring-white/30 ${tone}`} style={{ "--a": `${deg}deg` } as React.CSSProperties}>
                <Icon name={icon} className="h-5 w-5" />
              </span>
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}
