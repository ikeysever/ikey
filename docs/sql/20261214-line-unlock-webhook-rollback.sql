-- Candidate rollback after ingress has been stopped and the worker drained.
-- Keep the migration columns, indexes, historical receipts and existing commands.
BEGIN;
SET LOCAL lock_timeout = '3s';
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.line_audit_logs WHERE unlock_ready_at IS NOT NULL OR result='review_required') THEN
    RAISE EXCEPTION 'LINE unlock jobs remain; drain or reconcile before rollback';
  END IF;
END;
$$;
DROP FUNCTION IF EXISTS public.ikey_line_unlock_enqueue(uuid,jsonb);
DROP FUNCTION IF EXISTS public.ikey_line_unlock_work(uuid,jsonb,boolean);
DROP FUNCTION IF EXISTS public.ikey_line_unlock_receive(jsonb);
COMMIT;
