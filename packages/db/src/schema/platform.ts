import { jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/**
 * Ajustes de la PLATAFORMA (no de un negocio): por ejemplo, que modelos de IA se usan. Sin tenant_id y sin RLS, porque no
 * guardan datos de ningun cliente: cualquiera de los servicios (panel y worker) los lee. Solo se ESCRIBEN con la funcion
 * `operator_set_setting`, que exige ser operador (el rol de la aplicacion no tiene permiso de escribir la tabla).
 */
export const platformSettings = pgTable("platform_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid("updated_by"),
});
