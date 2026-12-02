-- Terminar la prueba gratis de un negocio YA (el operador la corta). Solo si la suscripcion sigue "en prueba": nunca toca a quien ya pago.
-- Quita tambien el "proximo cobro" programado, que si no mantendria el acceso. El cobro de Mercado Pago lo cancela la aplicacion.
CREATE FUNCTION operator_end_trial(p_tenant uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT app_is_operator() THEN
    RAISE EXCEPTION 'no autorizado';
  END IF;
  UPDATE subscriptions
     SET trial_ends_at = now() - interval '1 second', current_period_end = NULL, updated_at = now()
   WHERE tenant_id = p_tenant AND status = 'trialing';
  IF FOUND THEN
    INSERT INTO audit_log (tenant_id, user_id, action, entity, entity_id, diff)
    VALUES (p_tenant, app_user_id(), 'operator.end_trial', 'subscription', p_tenant::text, '{}'::jsonb);
  END IF;
  RETURN FOUND;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION operator_end_trial(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION operator_end_trial(uuid) TO empleado_app;
