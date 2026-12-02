-- operator_end_trial tambien corta a un negocio CANCELADO cuyo acceso restante viene solo de la prueba. La aplicacion ya comprobo
-- (en Mercado Pago) que no hay cobros aprobados; la base solo exige que sea operador.
CREATE OR REPLACE FUNCTION operator_end_trial(p_tenant uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NOT app_is_operator() THEN
    RAISE EXCEPTION 'no autorizado';
  END IF;
  UPDATE subscriptions
     SET trial_ends_at = now() - interval '1 second', current_period_end = NULL, updated_at = now()
   WHERE tenant_id = p_tenant AND status IN ('trialing', 'canceled');
  IF FOUND THEN
    INSERT INTO audit_log (tenant_id, user_id, action, entity, entity_id, diff)
    VALUES (p_tenant, app_user_id(), 'operator.end_trial', 'subscription', p_tenant::text, '{}'::jsonb);
  END IF;
  RETURN FOUND;
END
$$;
