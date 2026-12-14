-- Candidate migration. Verify in isolated Supabase/PostgreSQL before release.
BEGIN;
SET LOCAL lock_timeout = '3s';
CREATE OR REPLACE FUNCTION public.ikey_project_basic_settings_update(
  p_project_id text, p_actor_user_id text, p_session_hash text,
  p_project_name text, p_description text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE
  project public.projects%ROWTYPE;
  membership text;
  session_expiry timestamptz;
BEGIN
  IF p_project_id IS NULL OR p_project_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    OR p_project_name IS NULL OR char_length(p_project_name) NOT BETWEEN 1 AND 80
    OR btrim(p_project_name)='' OR p_project_name ~ '[[:cntrl:]]'
    OR p_description IS NULL OR char_length(p_description)>1000
    OR regexp_replace(p_description, E'[\r\n\t]', '', 'g') ~ '[[:cntrl:]]'
  THEN RETURN jsonb_build_object('code','INVALID_BASIC_SETTINGS'); END IF;

  PERFORM 1 FROM public.gen3_users
    WHERE user_id=p_actor_user_id AND account_status='active' FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('code','SESSION_INVALID'); END IF;

  BEGIN
    SELECT expires_at::timestamptz INTO STRICT session_expiry
    FROM public.auth_sessions
    WHERE user_id=p_actor_user_id AND session_token_hash=p_session_hash
      AND coalesce(revoked_at,'')='' FOR SHARE;
  EXCEPTION WHEN no_data_found OR too_many_rows THEN
    RETURN jsonb_build_object('code','SESSION_INVALID');
  END;
  IF session_expiry IS NULL OR session_expiry<=clock_timestamp()
    THEN RETURN jsonb_build_object('code','SESSION_INVALID'); END IF;

  SELECT * INTO project FROM public.projects WHERE project_id=p_project_id FOR UPDATE;
  IF NOT FOUND OR project.status IS NULL OR project.status='deleted'
    THEN RETURN jsonb_build_object('code','PROJECT_NOT_FOUND'); END IF;

  IF project.created_by_user_id IS DISTINCT FROM p_actor_user_id THEN
    BEGIN
      SELECT role INTO STRICT membership FROM public.project_access
      WHERE project_id=p_project_id AND user_id=p_actor_user_id
        AND entry_type='member' AND status='approved' FOR SHARE;
    EXCEPTION WHEN no_data_found OR too_many_rows THEN
      RETURN jsonb_build_object('code','NOT_PROJECT_ADMIN');
    END;
    IF membership IS DISTINCT FROM 'admin'
      THEN RETURN jsonb_build_object('code','NOT_PROJECT_ADMIN'); END IF;
  END IF;

  IF session_expiry<=clock_timestamp()
    THEN RETURN jsonb_build_object('code','SESSION_INVALID'); END IF;

  UPDATE public.projects SET project_name=p_project_name, description=p_description,
    updated_at=to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    WHERE project_id=p_project_id;
  SELECT * INTO project FROM public.projects WHERE project_id=p_project_id;
  IF NOT FOUND OR project.project_name IS DISTINCT FROM p_project_name
    OR project.description IS DISTINCT FROM p_description THEN
    RAISE EXCEPTION 'PROJECT_BASIC_SETTINGS_VERIFY_FAILED';
  END IF;
  RETURN jsonb_build_object('code','UPDATED','project',jsonb_build_object(
    'project_id',project.project_id,'project_name',project.project_name,'description',project.description,
    'status',project.status,'updated_at',project.updated_at));
END;
$$;
REVOKE ALL ON FUNCTION public.ikey_project_basic_settings_update(text,text,text,text,text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ikey_project_basic_settings_update(text,text,text,text,text)
  TO service_role;
COMMIT;
