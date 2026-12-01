import { isOperator } from "@empleado/db";
import { isModelId, probeModel } from "@empleado/llm";
import { NextResponse } from "next/server";
import { authed, failure, readJson, str } from "@/lib/api";
import { getDb } from "@/lib/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Pruebas hechas por operador y minuto (cada una es una llamada a OpenRouter). */
const recent = new Map<string, number[]>();

/** Prueba si un modelo contesta HOY y llama herramientas (los gratuitos se caen). Solo operador. */
export const POST = authed(async (req, ctx) => {
  if (!(await isOperator(getDb(), ctx.userId))) return failure("forbidden");
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) return NextResponse.json({ ok: false, error: "invalid", message: "Falta OPENROUTER_API_KEY en el servidor." }, { status: 400 });
  const model = str((await readJson(req)).model);
  if (!isModelId(model)) return failure("invalid");

  const now = Date.now();
  const times = (recent.get(ctx.userId) ?? []).filter((t) => now - t < 60_000);
  if (times.length >= 15) return failure("rate_limited");
  recent.set(ctx.userId, [...times, now]);

  const r = await probeModel({ apiKey, model });
  return NextResponse.json({ ok: true, model, works: r.ok, toolCall: r.toolCall, ms: r.ms, error: r.error ?? null });
});
