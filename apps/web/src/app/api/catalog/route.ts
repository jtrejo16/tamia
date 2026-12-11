import { getCatalog } from "@empleado/inbox";
import { NextResponse } from "next/server";
import { authed, respond } from "@/lib/api";
import { getDb } from "@/lib/server";

export const dynamic = "force-dynamic";

/** GET /api/catalog → el catalogo de la tienda (productos con variantes y las fotos, sin su contenido). */
export const GET = authed(async (_req, ctx) => {
  const r = await getCatalog(getDb(), ctx);
  return r.ok ? NextResponse.json(r) : respond(r);
});
