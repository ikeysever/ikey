-- Load only in an authorised operator session after checking the runbook.
-- The pg_temp function lasts only for this connection and never replays an event.
CREATE OR REPLACE FUNCTION pg_temp.ikey_reconcile_line_review(
  event_id text, expected_fingerprint text, ticket text, outcome text
) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE changed_id text;
BEGIN
  IF event_id IS NULL OR event_id !~ '^[A-Za-z0-9_-]{1,64}$'
    OR expected_fingerprint IS NULL OR expected_fingerprint !~ '^[0-9a-f]{64}$'
    OR ticket IS NULL OR ticket !~ '^[A-Z][A-Z0-9_-]{2,39}$'
    OR outcome IS NULL OR outcome NOT IN ('confirmed_applied','confirmed_not_applied') THEN
    RAISE EXCEPTION 'INVALID_RECONCILIATION_INPUT';
  END IF;

  UPDATE public.line_audit_logs
    SET result='reconciled',
        details=jsonb_build_object('ticket',ticket,'outcome',outcome,'reviewed_at',clock_timestamp(),
                                  'operator',current_user,'fingerprint',expected_fingerprint)::text,
        unlock_job=NULL
    WHERE unlock_event_id=event_id AND event_type='menu_unlock_event'
      AND result='review_required' AND unlock_ready_at IS NULL AND unlock_lease IS NULL
      AND encode(sha256(convert_to(unlock_job::text,'UTF8')),'hex')=expected_fingerprint
  RETURNING audit_id::text INTO changed_id;

  IF changed_id IS NULL THEN RAISE EXCEPTION 'REVIEW_MISSING_OR_CHANGED'; END IF;
  RETURN changed_id;
END;
$$;
