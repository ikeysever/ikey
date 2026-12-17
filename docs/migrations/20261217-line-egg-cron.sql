-- Apply only after the schema, worker deployment, secret provisioning and quotas have been verified.
-- Existing business tables and cron jobs are untouched.
create extension if not exists pg_cron;
create extension if not exists pg_net;
do $$
begin
 if not exists(select 1 from vault.secrets where name='ikey_egg_cron_secret') then
  perform vault.create_secret(replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-',''),'ikey_egg_cron_secret','Internal cron authentication');
 end if;
end $$;
select cron.schedule('ikey-egg-v1','* * * * *',$job$
 select net.http_post(
 url:='https://fijvtrddnozuotnbnxwl.supabase.co/functions/v1/ikey-egg-worker',
 headers:=jsonb_build_object('Content-Type','application/json','x-ikey-egg-worker',(select decrypted_secret from vault.decrypted_secrets where name='ikey_egg_cron_secret')),
 body:='{}'::jsonb,timeout_milliseconds:=25000
 )
 where exists(select 1 from vault.secrets where name='ikey_egg_line_token')
 and exists(select 1 from public.ikey_egg_reminders where enabled and due_at<=now() and (lease_until is null or lease_until<=now()));
$job$);
