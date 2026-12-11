import { getAppearance, setLogo } from "@empleado/inbox";
import { NextResponse } from "next/server";
import { authed, readJson, respond } from "@/lib/api";
import { getDb } from "@/lib/server";

export const dynamic = "force-dynamic";

/** Apariencia del panel del negocio (su logo). Lo ve todo el equipo; solo el dueño lo cambia. */
export const GET = authed(async (_req, ctx) => NextResponse.json({ ok: true, ...(await getAppearance(getDb(), ctx)) }));

export const POST = authed(async (req, ctx) => {
  const body = await readJson(req);
  const logo = typeof body.logo === "string" ? body.logo : null;
  return respond(await setLogo(getDb(), ctx, logo));
});
