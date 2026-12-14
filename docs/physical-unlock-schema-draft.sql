-- Review and test before applying. Existing commands remain serial-only.
begin;
alter table public.device_test_commands
 add column if not exists action text not null default 'SERIAL_TEST_UNLOCK'
 check (action in ('SERIAL_TEST_UNLOCK','PHYSICAL_UNLOCK')),
 add column if not exists execution_result text
 check (execution_result in ('UNLOCK_VERIFIED','UNLOCK_UNVERIFIED','SERIAL_PRINTED'));
-- New claim RPC is separate from legacy firmware protocol, using the same queue.
create or replace function public.ikey_device_command_claim(p_device_id text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v public.device_test_commands;
begin
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_device_id,0));
 update public.device_test_commands set status='expired'
 where device_id=p_device_id and status in ('pending','claimed') and expires_at<=now();
 if exists(select 1 from public.device_test_commands where device_id=p_device_id and status='claimed') then
 return jsonb_build_object('success',true,'command',null);
 end if;
 update public.device_test_commands set status='claimed',claimed_at=now()
 where command_id=(select command_id from public.device_test_commands
 where device_id=p_device_id and status='pending' and expires_at>now()
 order by created_at,command_id for update skip locked limit 1)
 returning * into v;
 if not found then return jsonb_build_object('success',true,'command',null); end if;
 return jsonb_build_object('success',true,'command',jsonb_build_object('command_id',v.command_id,'action',v.action));
end $$;
create or replace function public.ikey_physical_unlock_report(p_device_id text,p_command_id uuid,p_result text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare n integer;
begin
 if p_result is null or p_result not in ('UNLOCK_VERIFIED','UNLOCK_UNVERIFIED') then return false; end if;
 update public.device_test_commands set status='completed',completed_at=now(),execution_result=p_result
 where device_id=p_device_id and command_id=p_command_id and action='PHYSICAL_UNLOCK'
 and status='claimed' and expires_at>now();
 get diagnostics n=row_count;
 return n=1;
end $$;
revoke all on function public.ikey_device_command_claim(text),public.ikey_physical_unlock_report(text,uuid,text) from public,anon,authenticated;
grant execute on function public.ikey_device_command_claim(text),public.ikey_physical_unlock_report(text,uuid,text) to service_role;
commit;
-- BLOCKER: legacy claim/complete RPCs must be restricted to serial actions
-- before physical enqueue is enabled. Do not enable physical enqueue yet.
