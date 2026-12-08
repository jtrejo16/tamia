import { connectChannel, connectEmbeddedSignup, disconnectChannel } from "@empleado/inbox";
import { parseKey } from "@empleado/shared";
import { authed, failure, readJson, respond } from "@/lib/api";
import { socialDeps } from "@/lib/facebook";
import { env, getDb } from "@/lib/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** connect | embedded | disconnect — solo el dueño (lo valida el dominio). */
export const POST = authed<{ action: string }>(async (req, ctx, { action }) => {
  const db = getDb();
  if (action === "connect") {
    const deps = {
      key: parseKey(env("ENCRYPTION_KEY")),
      apiVersion: process.env.GRAPH_API_VERSION || "v23.0",
      baseUrl: process.env.GRAPH_BASE_URL || undefined,
    };
    return respond(await connectChannel(db, deps, ctx, await readJson(req)));
  }
  if (action === "embedded") {
    // Registro integrado de Meta (QR / coexistencia): el navegador entrega el codigo y los identificadores.
    const meta = socialDeps();
    if (!meta) return failure("not_found");
    const deps = { key: meta.key, appId: meta.appId, appSecret: meta.appSecret, apiVersion: meta.apiVersion, baseUrl: meta.baseUrl };
    return respond(await connectEmbeddedSignup(db, deps, ctx, await readJson(req)));
  }
  if (action === "disconnect") return respond(await disconnectChannel(db, ctx));
  return failure("not_found");
});
