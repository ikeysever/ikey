-- Separate production-only Vault and cron wiring. Do not enable delivery until the app is validated.
begin;
create schema if not exists ikey_wp_private;
revoke all on schema ikey_wp_private from public,anon,authenticated;
grant usage on schema ikey_wp_private to service_role;
create function ikey_wp_private.config(p_public text,p_private text) returns jsonb
 language plpgsql security definer set search_path=pg_catalog,vault as $$
declare keypair jsonb; secret text;
begin
 perform pg_advisory_xact_lock(381799120);
 select decrypted_secret::jsonb into keypair from vault.decrypted_secrets where name='ikey_wp_vapid_v1';
 if keypair is null then
  if p_public is null or length(p_public)<>87 or p_private is null or length(p_private)<>43 then return null;end if;
  keypair:=jsonb_build_object('publicKey',p_public,'privateKey',p_private);
  perform vault.create_secret(keypair::text,'ikey_wp_vapid_v1','iKey Web Push VAPID');
 end if;
 select decrypted_secret into secret from vault.decrypted_secrets where name='ikey_wp_cron_v1';
 if secret is null then
  secret:=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');
  perform vault.create_secret(secret,'ikey_wp_cron_v1','iKey Web Push cron HMAC');
 end if;
 return keypair||jsonb_build_object('cronSecret',secret);
end $$;
revoke all on function ikey_wp_private.config(text,text) from public,anon,authenticated;
grant execute on function ikey_wp_private.config(text,text) to service_role;
-- Invoker wrapper is server-only; the definer itself is in a non-exposed schema.
create function public.ikey_wp_config(p_public text,p_private text) returns jsonb
 language sql set search_path=pg_catalog,ikey_wp_private as $$ select ikey_wp_private.config(p_public,p_private) $$;
revoke all on function public.ikey_wp_config(text,text) from public,anon,authenticated;
grant execute on function public.ikey_wp_config(text,text) to service_role;
create function ikey_wp_private.tick() returns void language plpgsql set search_path=pg_catalog,public,vault as $$
declare ts text; sig text; secret text;
begin
 perform public.ikey_wp_prepare();
 if not exists(select 1 from public.ikey_wp_deliveries q join public.ikey_wp_events e on e.id=q.event_id join public.ikey_wp_devices d on d.id=q.device_id
 where (q.state='queued' or(q.state='sending' and q.lease_until<=now())) and q.tries<3 and q.retry_at<=now() and e.expires_at>now() and e.resolved_at is null
 and d.revoked_at is null and d.session_id=q.session_id and public.ikey_wp_session(d.user_id,d.session_id)
 and (e.kind='test' or exists(select 1 from public.ikey_wp_settings where singleton and enabled))) then return;end if;
 select decrypted_secret into secret from vault.decrypted_secrets where name='ikey_wp_cron_v1';
 if secret is null then return;end if;
 ts:=floor(extract(epoch from clock_timestamp()))::bigint::text;
 sig:=encode(extensions.hmac(ts,secret,'sha256'),'hex');
 perform net.http_post(url:='https://ikey.onrender.com/api/web-push/internal/tick',
 headers:=jsonb_build_object('Content-Type','application/json','x-ikey-wp-ts',ts,'x-ikey-wp-signature',sig),body:='{}'::jsonb,timeout_milliseconds:=90000);
end $$;
revoke all on function ikey_wp_private.tick() from public,anon,authenticated,service_role;
-- Jobs are independent of core iKey and do not start any LINE transport.
select cron.schedule('ikey-web-push-v1','* * * * *','select ikey_wp_private.tick()');
select cron.schedule('ikey-web-push-cleanup','23 18 * * *','select public.ikey_wp_cleanup()');
commit;
