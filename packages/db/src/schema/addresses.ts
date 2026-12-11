import { boolean, doublePrecision, index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { pk, tenantRef, timestamps } from "./core";
import { contacts } from "./channels";

/**
 * Direcciones de entrega de un cliente. Se guardan cuando el cliente las confirma (por ejemplo a partir de la ubicacion
 * que mando por WhatsApp) para que en la siguiente compra solo se le pregunte si es la misma.
 * La "predeterminada" es la ultima que confirmo.
 */
export const contactAddresses = pgTable(
  "contact_addresses",
  {
    id: pk(),
    tenantId: tenantRef(),
    contactId: uuid("contact_id")
      .notNull()
      .references(() => contacts.id, { onDelete: "cascade" }),
    /** "Casa", "Oficina"... (opcional). */
    label: text("label"),
    street: text("street").notNull(),
    extNumber: text("ext_number").notNull(),
    intNumber: text("int_number"),
    /** Colonia. */
    neighborhood: text("neighborhood"),
    city: text("city"),
    state: text("state"),
    postalCode: text("postal_code"),
    /** Entre que calles, color de la casa, etc. */
    references: text("references"),
    latitude: doublePrecision("latitude"),
    longitude: doublePrecision("longitude"),
    isDefault: boolean("is_default").notNull().default(false),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index("contact_addresses_contact_idx").on(t.tenantId, t.contactId)],
);
