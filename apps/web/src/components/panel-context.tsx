"use client";

import { createContext, useContext, type ReactNode } from "react";

export interface PanelInfo {
  userId: string;
  userName: string;
  role: "owner" | "agent" | "viewer";
  tenantName: string;
  /** Logo del negocio (data URL) o null: se muestra en la barra lateral. */
  logo: string | null;
  timezone: string;
  /** Modulos del negocio (citas, restaurante...): deciden el menu. */
  modules: string[];
  llmMode: "free" | "paid";
  /** Operador de la plataforma: ve el panel de operador. */
  isOperator: boolean;
  /** Si el asistente esta habilitado (aprobacion + suscripcion) y por que no. */
  access: { allowed: boolean; reason: string; banner: { kind: "trial" | "canceled"; endsAt: string } | null };
}

const Ctx = createContext<PanelInfo | null>(null);

export function PanelProvider({ value, children }: { value: PanelInfo; children: ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function usePanel(): PanelInfo {
  const v = useContext(Ctx);
  if (!v) throw new Error("usePanel debe usarse dentro de PanelProvider");
  return v;
}

export const canAct = (role: PanelInfo["role"]) => role === "owner" || role === "agent";
