-- Los avisos de pago de Mercado Pago (Orders) llegan a UNA sola URL de la app de Jovia y traen la cuenta vendedora (user_id),
-- no el negocio. Esta funcion cruza negocios pero solo devuelve el id del negocio dueno de esa cuenta conectada.
CREATE FUNCTION payment_connection_tenant(p_provider text, p_account_id text)
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT c.tenant_id FROM payment_connections c
  JOIN tenants t ON t.id = c.tenant_id AND t.status = 'active'
  WHERE c.provider = p_provider AND c.account_id = p_account_id AND c.status = 'active'
  LIMIT 1
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION payment_connection_tenant(text, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION payment_connection_tenant(text, text) TO empleado_app;
