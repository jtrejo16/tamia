CREATE TABLE "platform_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid
);
--> statement-breakpoint

-- Ajustes de la plataforma (modelos de IA...). El rol de la aplicacion SOLO puede leerlos; se escriben con operator_set_setting.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON platform_settings FROM empleado_app;
--> statement-breakpoint
GRANT SELECT ON platform_settings TO empleado_app;
--> statement-breakpoint

CREATE FUNCTION operator_set_setting(p_key text, p_value jsonb)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT app_is_operator() THEN
    RAISE EXCEPTION 'no autorizado';
  END IF;
  IF p_key IS NULL OR p_key !~ '^[a-z_]{1,40}$' THEN
    RAISE EXCEPTION 'clave invalida';
  END IF;
  INSERT INTO platform_settings (key, value, updated_at, updated_by)
  VALUES (p_key, p_value, now(), app_user_id())
  ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now(), updated_by = excluded.updated_by;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION operator_set_setting(text, jsonb) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION operator_set_setting(text, jsonb) TO empleado_app;
--> statement-breakpoint

-- Prueba gratis hasta una FECHA (el fin de ese dia en la zona horaria del negocio). Solo negocios con la suscripcion en prueba
-- (incluye la prueba ya vencida: asi se reabre). La fecha debe ser futura y de a lo mas un ano.
CREATE FUNCTION operator_set_trial_until(p_tenant uuid, p_until date)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_tz text;
  v_end timestamptz;
BEGIN
  IF NOT app_is_operator() THEN
    RAISE EXCEPTION 'no autorizado';
  END IF;
  IF p_until IS NULL THEN
    RAISE EXCEPTION 'fecha invalida';
  END IF;
  SELECT timezone INTO v_tz FROM tenants WHERE id = p_tenant;
  v_end := ((p_until::timestamp + interval '1 day') AT TIME ZONE coalesce(v_tz, 'America/Merida')) - interval '1 second';
  IF v_end <= now() OR v_end > now() + interval '366 days' THEN
    RAISE EXCEPTION 'fecha invalida';
  END IF;
  UPDATE subscriptions SET trial_ends_at = v_end, updated_at = now() WHERE tenant_id = p_tenant AND status = 'trialing';
  IF FOUND THEN
    INSERT INTO audit_log (tenant_id, user_id, action, entity, entity_id, diff)
    VALUES (p_tenant, app_user_id(), 'operator.trial_until', 'subscription', p_tenant::text, jsonb_build_object('until', p_until, 'endsAt', v_end));
  END IF;
  RETURN FOUND;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION operator_set_trial_until(uuid, date) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION operator_set_trial_until(uuid, date) TO empleado_app;
