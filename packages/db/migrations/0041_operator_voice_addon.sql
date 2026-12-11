-- Llamadas como complemento: el operador de la plataforma las habilita o deshabilita por negocio (tenants.profile.voice).
-- Los negocios que ya usaban la voz (ajustes activados o agente sincronizado) quedan habilitados para que nada se corte.
UPDATE tenants t
SET profile = jsonb_set(coalesce(t.profile, '{}'::jsonb), '{voice}', 'true'::jsonb)
WHERE EXISTS (SELECT 1 FROM voice_settings v WHERE v.tenant_id = t.id AND (v.enabled OR v.retell_agent_id IS NOT NULL));
--> statement-breakpoint
CREATE FUNCTION operator_set_voice_addon(p_tenant uuid, p_on boolean)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  previous boolean;
BEGIN
  IF NOT app_is_operator() THEN
    RAISE EXCEPTION 'no autorizado';
  END IF;
  IF p_on IS NULL THEN
    RAISE EXCEPTION 'valor invalido';
  END IF;
  SELECT coalesce((profile->>'voice')::boolean, false) INTO previous FROM tenants WHERE id = p_tenant;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;
  IF previous = p_on THEN
    RETURN previous; -- ya estaba asi: no se toca nada ni se deja registro
  END IF;
  UPDATE tenants SET profile = jsonb_set(coalesce(profile, '{}'::jsonb), '{voice}', to_jsonb(p_on)), updated_at = now() WHERE id = p_tenant;
  -- Al quitarlo, la voz se apaga tambien: el negocio deja de contestar llamadas aunque el numero siga apuntando a Retell.
  IF NOT p_on THEN
    UPDATE voice_settings SET enabled = false, updated_at = now() WHERE tenant_id = p_tenant;
  END IF;
  INSERT INTO audit_log (tenant_id, user_id, action, entity, entity_id, diff)
  VALUES (p_tenant, app_user_id(), 'operator.set_voice_addon', 'tenant', p_tenant::text, jsonb_build_object('from', previous, 'to', p_on));
  RETURN previous;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION operator_set_voice_addon(uuid, boolean) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION operator_set_voice_addon(uuid, boolean) TO empleado_app;
