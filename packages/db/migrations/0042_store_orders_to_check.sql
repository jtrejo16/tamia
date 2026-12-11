-- Pedidos de la tienda que siguen esperando pago con una orden de Mercado Pago de los ultimos 3 dias: el worker les pregunta a
-- Mercado Pago como van, por si el aviso (webhook) no llego. Cruza negocios pero solo devuelve ids.
CREATE FUNCTION store_orders_to_check(p_limit integer)
RETURNS TABLE (tenant_id uuid, order_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT o.tenant_id, o.id
  FROM store_orders o
  JOIN tenants t ON t.id = o.tenant_id AND t.status = 'active'
  WHERE o.status = 'awaiting_payment' AND o.payment_provider = 'mercadopago' AND o.payment_preference_id IS NOT NULL
    AND o.created_at > now() - interval '3 days'
  ORDER BY o.created_at
  LIMIT p_limit
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION store_orders_to_check(integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION store_orders_to_check(integer) TO empleado_app;
