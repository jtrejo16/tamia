ALTER TABLE "store_orders" ADD COLUMN "payment_reminded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "store_settings" ADD COLUMN "payment_reminder_hours" integer DEFAULT 3 NOT NULL;--> statement-breakpoint
-- Pedidos con liga de pago vigente que siguen sin pagarse pasadas las horas de recordatorio del negocio (3 por defecto; 0 = no
-- recordar). Cruza negocios pero solo devuelve ids. Se recuerda una sola vez (payment_reminded_at).
CREATE FUNCTION store_orders_to_remind(p_limit integer)
RETURNS TABLE (tenant_id uuid, order_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT o.tenant_id, o.id
  FROM store_orders o
  JOIN tenants t ON t.id = o.tenant_id AND t.status = 'active'
  LEFT JOIN store_settings s ON s.tenant_id = o.tenant_id
  WHERE o.status = 'awaiting_payment' AND o.payment_url IS NOT NULL AND o.payment_reminded_at IS NULL
    AND COALESCE(s.payment_reminder_hours, 3) > 0
    AND o.created_at < now() - make_interval(hours => COALESCE(s.payment_reminder_hours, 3))
    AND o.created_at > now() - interval '3 days'
    AND (o.payment_expires_at IS NULL OR o.payment_expires_at > now() + interval '1 hour')
    AND (o.payment_status IS NULL OR o.payment_status NOT IN ('failed', 'canceled', 'cancelled', 'rejected', 'expired'))
  ORDER BY o.created_at
  LIMIT p_limit
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION store_orders_to_remind(integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION store_orders_to_remind(integer) TO empleado_app;
