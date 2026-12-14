-- P02-A3. Apply only to an isolated database before release review.
-- Keep the existing LINE audit table and serial command queue.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '60s';
alter table public.line_audit_logs
  add column if not exists unlock_event_id text,
  add column if not exists unlock_job jsonb,
  add column if not exists unlock_lease uuid,
  add column if not exists unlock_ready_at timestamptz;
create unique index if not exists ikey_line_unlock_event_key
  on public.line_audit_logs(unlock_event_id) where unlock_event_id is not null;
create index if not exists ikey_line_unlock_ready
  on public.line_audit_logs(unlock_ready_at) where unlock_ready_at is not null;

create or replace function public.ikey_line_unlock_receive(p_events jsonb)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
  insert into public.line_audit_logs
    (audit_id,line_user_id,event_type,result,details,created_at,unlock_event_id,unlock_job,unlock_ready_at)
  select (jsonb_populate_record(null::public.line_audit_logs, jsonb_build_object('audit_id',pg_catalog.gen_random_uuid()))).audit_id, e->'source'->>'userId','menu_unlock_event','received','',
    now(), e->>'webhookEventId', jsonb_build_object('event',e),now()
  from jsonb_array_elements(p_events) e
  on conflict (unlock_event_id) where unlock_event_id is not null do nothing;
  return true;
end;
$$;

create or replace function public.ikey_line_unlock_work(p_lease uuid, p_job jsonb default null, p_done boolean default false)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v public.line_audit_logs;
begin
  if p_job is null then
    select * into v from public.line_audit_logs
    where unlock_ready_at<=now() order by unlock_ready_at,audit_id
    for update skip locked limit 1;
    if not found then return null; end if;
    update public.line_audit_logs set unlock_lease=p_lease, unlock_ready_at=now()+interval '120 seconds'
      where audit_id=v.audit_id;
    return v.unlock_job;
  end if;
  update public.line_audit_logs set
    unlock_job=case when p_done then null else unlock_job || p_job end,
    unlock_lease=null,
    unlock_ready_at=case when p_done then null else now() end,
    result=case when not p_done then 'notification_pending'
                when p_job->>'notificationExpired'='true' then 'notification_expired' else 'finished' end
  where unlock_lease=p_lease and unlock_ready_at>now();
  return to_jsonb(found);
end;
$$;

create or replace function public.ikey_line_unlock_enqueue(p_lease uuid,p_command jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v public.line_audit_logs;
declare c public.device_test_commands;
begin
  select * into v from public.line_audit_logs where unlock_lease=p_lease and unlock_ready_at>now() for update;
  if not found then raise exception 'LINE_UNLOCK_LEASE_EXPIRED'; end if;
  select * into c from public.device_test_commands where command_id=(p_command->>'command_id')::uuid;
  if found then return to_jsonb(c); end if;
  if to_timestamp((v.unlock_job->'event'->>'timestamp')::double precision/1000) not between
    now()-interval '45 seconds' and now()+interval '5 seconds' then raise exception 'LINE_UNLOCK_EVENT_EXPIRED'; end if;
  insert into public.device_test_commands(command_id,project_id,device_id,actor_user_id,expires_at)
    values((p_command->>'command_id')::uuid,p_command->>'project_id',p_command->>'device_id',
      p_command->>'actor_user_id',now()+interval '45 seconds')
    on conflict (command_id) do nothing;
  select * into c from public.device_test_commands where command_id=(p_command->>'command_id')::uuid;
  update public.line_audit_logs set unlock_job=jsonb_set(unlock_job,'{queued}',
    coalesce(unlock_job->'queued','[]'::jsonb)||jsonb_build_array(c.device_id))
    where audit_id=v.audit_id;
  return to_jsonb(c);
end;
$$;

revoke all on function public.ikey_line_unlock_receive(jsonb),public.ikey_line_unlock_work(uuid,jsonb,boolean),
  public.ikey_line_unlock_enqueue(uuid,jsonb) from public,anon,authenticated;
grant execute on function public.ikey_line_unlock_receive(jsonb),public.ikey_line_unlock_work(uuid,jsonb,boolean),
  public.ikey_line_unlock_enqueue(uuid,jsonb) to service_role;
COMMIT;
