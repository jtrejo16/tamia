import { getProductImage } from "@empleado/inbox";
import { authed, failure } from "@/lib/api";
import { getDb } from "@/lib/server";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** GET /api/catalog/image/:id → la foto de un producto (solo para el equipo del negocio). Una foto no cambia: se guarda en caché. */
export const GET = authed<{ id: string }>(async (_req, ctx, { id }) => {
  if (!UUID.test(id)) return failure("bad_request");
  const r = await getProductImage(getDb(), ctx, id);
  if (!r.ok) return failure("not_found");
  return new Response(new Uint8Array(r.data), {
    headers: { "Content-Type": r.mimeType, "Cache-Control": "private, max-age=86400, immutable", "X-Content-Type-Options": "nosniff" },
  });
});
