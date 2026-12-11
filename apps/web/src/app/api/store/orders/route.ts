import { listStoreOrders } from "@empleado/inbox";
import { NextResponse } from "next/server";
import { authed, respond } from "@/lib/api";
import { getDb } from "@/lib/server";

export const dynamic = "force-dynamic";

const STATUSES = new Set(["all", "awaiting_payment", "paid", "shipped", "delivered", "cancelled"]);

/** GET /api/store/orders?status=... → pedidos de la tienda (los 200 mas recientes). */
export const GET = authed(async (req, ctx) => {
  const s = new URL(req.url).searchParams.get("status") ?? "all";
  const r = await listStoreOrders(getDb(), ctx, { status: (STATUSES.has(s) ? s : "all") as never });
  return r.ok ? NextResponse.json(r) : respond(r);
});
