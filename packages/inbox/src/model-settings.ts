import { getPlatformSetting, isOperator, operatorSetSettingRow, type Database } from "@empleado/db";
import { parseModelSettings, validateModelSettings, type ModelSettings } from "@empleado/llm";
import type { OperatorError } from "./operator";
import { fail, type Failure, type Success } from "./types";

/** Clave en `platform_settings` donde el operador guarda los modelos de IA (modo, cadena gratuita y modelos de cada plan). */
export const MODEL_SETTINGS_KEY = "models";

/** Los ajustes en crudo, tal como estan guardados (o null): es lo que lee el proveedor de IA de los servicios. */
export function loadModelSettingsRaw(db: Database): Promise<unknown | null> {
  return getPlatformSetting(db, MODEL_SETTINGS_KEY);
}

/** Los ajustes vigentes, ya validados (con los valores de fabrica donde falte algo). */
export async function getModelSettings(db: Database): Promise<ModelSettings> {
  return parseModelSettings(await loadModelSettingsRaw(db));
}

/**
 * Guarda los modelos que eligio el operador. Valida todo antes (no se guarda nada a medias) y la base exige que sea
 * operador. El motivo de un rechazo va en `message`, en espanol, para mostrarlo tal cual.
 */
export async function operatorSaveModelSettings(
  db: Database,
  userId: string,
  input: unknown,
): Promise<Success<{ settings: ModelSettings }> | (Failure<OperatorError> & { message?: string })> {
  if (!(await isOperator(db, userId))) return fail("forbidden");
  const v = validateModelSettings(input);
  if (!v.ok) return { ...fail("invalid"), message: v.error };
  await operatorSetSettingRow(db, userId, MODEL_SETTINGS_KEY, v.settings);
  return { ok: true, settings: v.settings };
}
