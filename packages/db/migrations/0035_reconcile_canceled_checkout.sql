-- La conciliacion tambien revisa negocios CANCELADOS con actividad reciente: si un cancelado vuelve a suscribirse y se pierde el aviso
-- de Mercado Pago, sin esto se quedaba cancelado aunque ya hubiera pagado. Los cancelados viejos (mas de 3 dias sin cambios) siguen fuera.
CREATE OR REPLACE FUNCTION billing_due_reconciliation(p_limit integer, p_every interval)
RETURNS TABLE (preapproval_id text, status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT s.mp_preapproval_id, s.status::text
  FROM subscriptions s
  WHERE s.mp_preapproval_id IS NOT NULL
    AND s.status <> 'comped'
    AND ((s.status <> 'canceled' AND s.card_authorized) OR s.updated_at > now() - interval '3 days')
    AND (s.reconciled_at IS NULL OR s.reconciled_at < now() - p_every)
  ORDER BY coalesce(s.reconciled_at, 'epoch'::timestamptz)
  LIMIT p_limit
$$;
