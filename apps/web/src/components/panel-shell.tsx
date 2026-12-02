"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useMemo, type ReactNode } from "react";
import { api, useLiveUpdates, usePolling } from "@/lib/client";
import { PanelProvider, type PanelInfo } from "./panel-context";
import { Badge, cx } from "./ui";

const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
);

const ICONS = {
  inbox: "M21 11.5a8.4 8.4 0 0 1-9 8.4 8.6 8.6 0 0 1-3.7-.8L3 21l1.9-5.2A8.4 8.4 0 1 1 21 11.5Z",
  check: "M9 12l2 2 4-4M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z",
  calendar: "M8 2v4M16 2v4M3 9h18M5 4h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z",
  flask: "M9 3h6M10 3v6L4.5 19a1.5 1.5 0 0 0 1.3 2.2h12.4a1.5 1.5 0 0 0 1.3-2.2L14 9V3",
  chart: "M4 20V10M10 20V4M16 20v-7M22 20H2",
  out: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9",
  phone: "M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2Z",
  bag: "M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4ZM3 6h18M16 10a4 4 0 0 1-8 0",
  utensils: "M5 3v7a2 2 0 0 0 2 2h0a2 2 0 0 0 2-2V3M7 3v18M19 3c-2.2 1.5-3 4-3 7 0 1.7 1.3 3 3 3v8",
  users: "M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8",
  cog: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z",
};

interface NavItem {
  href: string;
  label: string;
  icon: string;
  badge: "attention" | "approvals" | "orders" | "reservations" | "setup" | null;
  /** Solo se muestra a los negocios que tienen este modulo. Sin valor: es del nucleo y siempre esta. */
  module?: string;
}

const ITEMS: NavItem[] = [
  { href: "/bandeja", label: "Bandeja", icon: ICONS.inbox, badge: "attention" },
  { href: "/aprobaciones", label: "Aprobaciones", icon: ICONS.check, badge: "approvals" },
  { href: "/citas", label: "Citas", icon: ICONS.calendar, badge: null, module: "citas" },
  { href: "/clientes", label: "Clientes", icon: ICONS.users, badge: null },
  { href: "/llamadas", label: "Llamadas", icon: ICONS.phone, badge: null },
  { href: "/estadisticas", label: "Estadísticas", icon: ICONS.chart, badge: null },
  { href: "/probador", label: "Probador", icon: ICONS.flask, badge: null },
  { href: "/configuracion", label: "Ajustes", icon: ICONS.cog, badge: null },
];

/** «Primeros pasos»: aparece primero mientras falten pasos (el resumen trae el porcentaje en `setup`). */
const SETUP_ITEM: NavItem = { href: "/inicio", label: "Primeros pasos", icon: ICONS.check, badge: "setup" };

/** Pantallas que aporta cada modulo (el de restaurante sumara Pedidos y Reservaciones). Van despues de «Aprobaciones». */
const MODULE_NAV: Record<string, NavItem[]> = {
  restaurante: [
    { href: "/pedidos", label: "Pedidos", icon: ICONS.bag, badge: "orders" },
    { href: "/reservaciones", label: "Reservaciones", icon: ICONS.calendar, badge: "reservations" },
    { href: "/menu", label: "Menú", icon: ICONS.utensils, badge: null },
  ],
};

/** Menu del panel de un negocio: el nucleo, mas las pantallas de sus modulos. Con "citas" queda igual que siempre. */
export function navFor(modules: readonly string[]): NavItem[] {
  const base = ITEMS.filter((i) => !i.module || modules.includes(i.module));
  const extra = modules.flatMap((m) => MODULE_NAV[m] ?? []);
  const at = base.findIndex((i) => i.href === "/aprobaciones") + 1;
  return [...base.slice(0, at), ...extra, ...base.slice(at)];
}

const ACCESS_TEXT: Record<string, string> = {
  tenant_pending: "Tu cuenta está en revisión; en cuanto la aprobemos empezará a responder. Mientras, puedes configurar tu negocio.",
  tenant_inactive: "Tu negocio está pausado. Contacta a soporte.",
  no_subscription: "No hay una suscripción registrada.",
  trial_ended: "Terminó tu prueba gratis.",
  payment_overdue: "No se pudo cobrar tu suscripción.",
  canceled: "La suscripción está cancelada.",
};

/** Aviso discreto: pocos dias de prueba sin plan elegido, o suscripcion cancelada cuyo acceso sigue corriendo. */
function TrialNote({ banner, owner }: { banner: { kind: "trial" | "canceled"; endsAt: string }; owner: boolean }) {
  const end = new Date(banner.endsAt);
  const days = Math.ceil((end.getTime() - Date.now()) / 86_400_000);
  const when = days <= 0 ? "hoy" : `en ${days} día${days === 1 ? "" : "s"}`;
  if (banner.kind === "trial" && (days > 5 || days < 0)) return null;
  const date = end.toLocaleDateString("es-MX", { day: "numeric", month: "long", year: "numeric" });
  return (
    <div className="border-b border-sky-200 bg-sky-50 px-4 py-1.5 text-sm text-sky-900">
      {banner.kind === "trial"
        ? <>Tu prueba gratis termina {when}.</>
        : <>Cancelaste tu suscripción: tu asistente sigue activo hasta el <strong>{date}</strong> ({when}).</>}{" "}
      {owner && <Link href="/facturacion" className="font-semibold underline">{banner.kind === "trial" ? "Elegir plan" : "Reactivar"}</Link>}
    </div>
  );
}

export function PanelShell({ info, children }: { info: PanelInfo; children: ReactNode }) {
  const pathname = usePathname();
  const baseNav = useMemo(() => navFor(info.modules), [info.modules]);
  useLiveUpdates();
  const { data: counts } = usePolling<{ ok: true; attention: number; approvals: number; orders?: number; reservations?: number; setup?: number; worker: boolean; access?: { allowed: boolean; reason: string; banner: { kind: "trial" | "canceled"; endsAt: string } | null } }>("/api/summary", 6000);
  // «Primeros pasos» va primero mientras el avance no llegue a 100 %.
  const nav = useMemo(() => (counts?.setup !== undefined && counts.setup < 100 ? [SETUP_ITEM, ...baseNav] : baseNav), [baseNav, counts?.setup]);
  // La del servidor al cargar la pagina; la del resumen la mantiene al dia sin recargar (por ejemplo, al pagar).
  const access = counts?.access ?? info.access;
  const sendingDown = counts !== null && counts.worker === false;

  async function logout() {
    await api("/api/auth/logout", { method: "POST" });
    window.location.href = "/login";
  }

  const badge = (key: "attention" | "approvals" | "orders" | "reservations" | "setup" | null) => {
    const n = key && counts ? (counts[key] ?? 0) : 0;
    if (key === "setup") {
      return (
        <span className="ml-auto rounded-full bg-teal-600 px-1.5 text-xs font-semibold text-white" aria-label={`${n} por ciento de avance`}>
          {n}%
        </span>
      );
    }
    return n > 0 ? (
      <span className="ml-auto rounded-full bg-amber-500 px-1.5 text-xs font-semibold text-white" aria-label={`${n} pendientes`}>
        {n > 99 ? "99+" : n}
      </span>
    ) : null;
  };

  return (
    <PanelProvider value={info}>
      <div className="flex h-dvh flex-col lg:flex-row">
        {/* Barra lateral (escritorio) */}
        <aside className="hidden w-64 shrink-0 flex-col bg-night bg-[radial-gradient(120%_55%_at_0%_0%,rgb(74_143_206/0.34),transparent_62%)] text-white lg:flex">
          <div className="p-5">
            <div className="flex items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/brand/jovia-mark.png" alt="" width={256} height={216} className="h-9 w-auto shrink-0" />
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-white">{info.tenantName}</p>
                <p className="text-xs text-white/75">Jovia</p>
              </div>
            </div>
          </div>
          <nav className="flex-1 space-y-1 overflow-y-auto px-3">
            {nav.map((item) => {
              const active = pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cx(
                    "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition duration-150 ease-out active:scale-[0.98]",
                    active ? "bg-white text-night shadow-sm" : "text-white/75 hover:bg-white/10 hover:text-white",
                  )}
                >
                  <Icon d={item.icon} />
                  {item.label}
                  {badge(item.badge)}
                </Link>
              );
            })}
          </nav>
          <div className="space-y-2 border-t border-white/10 p-4">
            {/* Solo el operador de la plataforma ve que la IA es gratuita: los clientes no. */}
            {info.isOperator && info.llmMode === "free" && (
              <Badge tone="amber" className="w-full justify-center py-1">
                IA gratuita · solo pruebas
              </Badge>
            )}
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-white">{info.userName}</p>
                <p className="text-xs text-white/75">{{ owner: "Dueño", agent: "Recepción", viewer: "Solo lectura" }[info.role]}</p>
              </div>
              <button onClick={logout} title="Cerrar sesión" aria-label="Cerrar sesión" className="flex h-11 w-11 items-center justify-center rounded-xl text-white/70 transition duration-150 ease-out hover:bg-white/10 hover:text-white active:scale-[0.97]">
                <Icon d={ICONS.out} />
              </button>
            </div>
            <Link href="/cuenta" className="block rounded-lg py-1.5 text-center text-xs font-medium text-teal-300 hover:text-white">Mi cuenta y contraseña</Link>
            {info.role === "owner" && <Link href="/facturacion" className="block rounded-lg py-1.5 text-center text-xs font-medium text-teal-300 hover:text-white">Facturación</Link>}
            {info.isOperator && <Link href="/operador" className="block rounded-lg py-1.5 text-center text-xs font-medium text-teal-300 hover:text-white">Operador de la plataforma</Link>}
          </div>
        </aside>

        {/* Barra superior (celular) */}
        <header className="flex items-center justify-between bg-night px-4 py-2.5 text-white lg:hidden">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{info.tenantName}</p>
            {info.isOperator && info.llmMode === "free" && <p className="text-xs text-amber-300">IA gratuita · solo pruebas</p>}
          </div>
          <div className="flex items-center gap-1">
            {info.role === "owner" && <Link href="/facturacion" className="flex min-h-11 items-center rounded-lg px-2 text-xs font-medium text-teal-300 hover:bg-white/10">Plan</Link>}
            {info.isOperator && <Link href="/operador" className="flex min-h-11 items-center rounded-lg px-2 text-xs font-medium text-teal-300 hover:bg-white/10">Operador</Link>}
            <Link href="/cuenta" className="flex min-h-11 items-center rounded-lg px-2 text-xs font-medium text-teal-300 hover:bg-white/10">Mi cuenta</Link>
            <button onClick={logout} className="flex h-11 w-11 items-center justify-center rounded-lg text-white/70 hover:bg-white/10" title="Cerrar sesión" aria-label="Cerrar sesión">
              <Icon d={ICONS.out} />
            </button>
          </div>
        </header>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {!access.allowed && (
            <div role="alert" className="border-b border-amber-300 bg-amber-100 px-4 py-2 text-sm text-amber-900">
              <strong>El asistente está detenido.</strong>{" "}
              {ACCESS_TEXT[access.reason] ?? "Revisa tu suscripción."}{" "}
              {info.role === "owner" && access.reason !== "tenant_pending" && access.reason !== "tenant_inactive" && (
                <Link href="/facturacion" className="font-semibold underline">Ver planes</Link>
              )}
            </div>
          )}
          {access.allowed && access.banner && <TrialNote banner={access.banner} owner={info.role === "owner"} />}
          {sendingDown && (
            <div role="alert" className="border-b border-amber-300 bg-amber-100 px-4 py-2 text-sm text-amber-900">
              <strong>El servicio de envío de WhatsApp está detenido.</strong> Lo que escribas o apruebes queda en cola y llegará al cliente cuando se reanude.
            </div>
          )}
          <main className="min-h-0 min-w-0 flex-1">{children}</main>
        </div>

        {/* Barra inferior (celular) */}
        <nav className="flex overflow-x-auto bg-night lg:hidden">
          {nav.map((item) => {
            const active = pathname.startsWith(item.href);
            const n = item.badge && counts ? (counts[item.badge] ?? 0) : 0;
            return (
              <Link key={item.href} href={item.href} className={cx("relative flex min-h-14 min-w-[76px] flex-1 flex-col items-center justify-center gap-0.5 py-2 text-xs font-medium transition-colors", active ? "text-teal-300" : "text-white/80")}>
                <Icon d={item.icon} />
                {item.label}
                {(n > 0 || item.badge === "setup") && (
                  <span className={cx("absolute right-[22%] top-1 rounded-full px-1.5 text-[10px] font-semibold text-white", item.badge === "setup" ? "bg-teal-600" : "bg-amber-500")}>{item.badge === "setup" ? `${n}%` : n}</span>
                )}
              </Link>
            );
          })}
        </nav>
      </div>
    </PanelProvider>
  );
}
