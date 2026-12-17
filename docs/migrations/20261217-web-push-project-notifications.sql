begin;
alter table public.ikey_wp_events drop constraint ikey_wp_events_kind_check;
alter table public.ikey_wp_events add constraint ikey_wp_events_kind_check check(kind in ('wake','sleep','test','unlock'));
alter table public.ikey_wp_events add column project_id text, add column unlock_type text;
create table public.ikey_wp_project_subscriptions(
 user_id text not null,project_id text not null,physical boolean not null default false,serial boolean not null default false,
 physical_since timestamptz not null default now(),serial_since timestamptz not null default now(),
 primary key(user_id,project_id)
);
create index ikey_wp_project_subscriptions_project_idx on public.ikey_wp_project_subscriptions(project_id);
alter table public.ikey_wp_project_subscriptions enable row level security;
revoke all on public.ikey_wp_project_subscriptions from public,anon,authenticated;
grant select,insert,update,delete on public.ikey_wp_project_subscriptions to service_role;
create function public.ikey_wp_project_admin(p_user text,p_project text) returns boolean language sql stable set search_path=pg_catalog,public as $$
 select exists(select 1 from public.projects p join public.gen3_users u on u.user_id=p_user where p.project_id=p_project and p.status='active' and (u.account_status='active' or (u.account_status='temporarily_locked' and public.ikey_wp_time(u.locked_until)<=now())) and (p.created_by_user_id=p_user or exists(select 1 from public.project_access a where a.project_id=p_project and a.user_id=p_user and a.entry_type='member' and a.status='approved' and a.role='admin')))
$$;
create function public.ikey_wp_unlock_allowed(p_user text,p_project text,p_type text) returns boolean language sql stable set search_path=pg_catalog,public as $$
 select public.ikey_wp_project_admin(p_user,p_project) and exists(select 1 from public.ikey_wp_project_subscriptions s where s.user_id=p_user and s.project_id=p_project and ((p_type='physical' and s.physical) or (p_type='serial' and s.serial)))
$$;
create function public.ikey_wp_project_pref(p_user text,p_project text) returns jsonb language sql stable set search_path=pg_catalog,public as $$
 select case when not public.ikey_wp_project_admin(p_user,p_project) then null else jsonb_build_object('physical',coalesce((select physical from public.ikey_wp_project_subscriptions where user_id=p_user and project_id=p_project),false),'serial',coalesce((select serial from public.ikey_wp_project_subscriptions where user_id=p_user and project_id=p_project),false)) end
$$;
create function public.ikey_wp_project_subscribe(p_user text,p_project text,p_physical boolean,p_serial boolean) returns boolean language plpgsql set search_path=pg_catalog,public as $$
begin
 if not public.ikey_wp_project_admin(p_user,p_project) or p_physical is null or p_serial is null then return false;end if;
 insert into public.ikey_wp_project_subscriptions(user_id,project_id,physical,serial) values(p_user,p_project,p_physical,p_serial)
 on conflict(user_id,project_id) do update set physical_since=case when excluded.physical and not ikey_wp_project_subscriptions.physical then now() else ikey_wp_project_subscriptions.physical_since end,serial_since=case when excluded.serial and not ikey_wp_project_subscriptions.serial then now() else ikey_wp_project_subscriptions.serial_since end,physical=excluded.physical,serial=excluded.serial;
 return true;
end $$;
-- Read only genuine completed command records; never trigger an unlock.
create function public.ikey_wp_device_health(p_user text) returns table(id uuid,state text,result_code text)
 language sql stable set search_path=pg_catalog,public as $$
 select d.id,q.state,q.result_code from public.ikey_wp_devices d left join lateral (
 select x.state,x.result_code from public.ikey_wp_deliveries x where x.device_id=d.id and x.session_id=d.session_id and x.state in ('accepted','failed') order by x.updated_at desc limit 1
 ) q on true where d.user_id=p_user and d.revoked_at is null
$$;
create function public.ikey_wp_prepare_unlock() returns integer language plpgsql set search_path=pg_catalog,public as $$
declare n integer;
begin
 if not exists(select 1 from public.ikey_wp_settings where singleton and enabled) then return 0;end if;
 with candidates as (
 select s.user_id,c.project_id,c.command_id,c.completed_at,
 case when c.action='PHYSICAL_UNLOCK' then 'physical' else 'serial' end as typ
 from public.ikey_wp_project_subscriptions s join public.device_test_commands c on c.project_id=s.project_id
 where c.status='completed' and c.completed_at>now()-interval '24 hours' and c.completed_at<=now()
 and ((s.physical and c.action='PHYSICAL_UNLOCK' and c.execution_result='UNLOCK_VERIFIED' and c.completed_at>=s.physical_since) or (s.serial and c.action='SERIAL_TEST_UNLOCK' and c.completed_at>=s.serial_since))
 and public.ikey_wp_project_admin(s.user_id,s.project_id)
 and not exists(select 1 from public.ikey_wp_events e where e.user_id=s.user_id and e.kind='unlock' and e.run_id=c.command_id)
 order by c.completed_at limit 100
 ), ins as (
 insert into public.ikey_wp_events(user_id,kind,run_id,attempt,title,body,expires_at,project_id,unlock_type)
 select user_id,'unlock',command_id,1,case when typ='physical' then 'iKey 開鎖結果通知' else 'iKey 序列埠測試通知' end,
 case when typ='physical' then '裝置已回報開鎖驗證成功。請登入查閱專案。' else '序列埠測試已完成（非實體開鎖）。請登入查閱專案。' end,completed_at+interval '24 hours',project_id,typ from candidates
 on conflict(user_id,kind,run_id,attempt) do nothing returning id,user_id
 ), fanout as (
 insert into public.ikey_wp_deliveries(event_id,device_id,session_id)
 select i.id,d.id,d.session_id from ins i join public.ikey_wp_devices d on d.user_id=i.user_id
 where d.revoked_at is null and d.verified_at is not null and public.ikey_wp_session(d.user_id,d.session_id)
 on conflict do nothing returning 1
 ) select count(*) into n from ins;
 return n;
end $$;
create or replace function public.ikey_wp_claim() returns table(event_id uuid,device_id uuid,claim_id uuid,endpoint text,p256dh text,auth_secret text,title text,body text,kind text,expires_at timestamptz,attempt integer,test_code text,mode text,run_id uuid)
 language plpgsql set search_path=pg_catalog,public as $$
begin
 -- Bounded batch, no accepted-delivery retries; a lease prevents concurrent senders.
 return query with picked as (
 select q.event_id,q.device_id from public.ikey_wp_deliveries q join public.ikey_wp_events e on e.id=q.event_id
 join public.ikey_wp_devices d on d.id=q.device_id
 where (q.state='queued' or(q.state='sending' and q.lease_until<=now())) and q.retry_at<=now() and q.tries<3
 and e.expires_at>now() and e.resolved_at is null and d.revoked_at is null and d.user_id=e.user_id and d.session_id=q.session_id
 and public.ikey_wp_session(d.user_id,d.session_id) and (e.kind<>'unlock' or public.ikey_wp_unlock_allowed(e.user_id,e.project_id,e.unlock_type)) and (e.kind='test' or (d.verified_at is not null and exists(select 1 from public.ikey_wp_settings where singleton and enabled)))
 order by case when e.kind='unlock' then 0 when e.kind='test' then 1 else 2 end,q.retry_at limit 20 for update of q skip locked
 ), claimed as (
 update public.ikey_wp_deliveries q set state='sending',tries=q.tries+1,lease_until=now()+interval '90 seconds',claim_id=gen_random_uuid(),updated_at=now()
 from picked p where q.event_id=p.event_id and q.device_id=p.device_id returning q.*
 )
 select q.event_id,q.device_id,q.claim_id,d.endpoint,d.p256dh,d.auth_secret,e.title,e.body,e.kind,e.expires_at,e.attempt,e.test_code,coalesce(r.mode,'one'),e.run_id
 from claimed q join public.ikey_wp_events e on e.id=q.event_id join public.ikey_wp_devices d on d.id=q.device_id left join public.ikey_wp_reminders r on r.user_id=e.user_id and r.kind=e.kind and r.run_id=e.run_id;
end $$;
create or replace function public.ikey_wp_ready(p_event uuid,p_device uuid,p_claim uuid) returns boolean
 language sql stable set search_path=pg_catalog,public as $$
 select exists(select 1 from public.ikey_wp_deliveries q join public.ikey_wp_events e on e.id=q.event_id join public.ikey_wp_devices d on d.id=q.device_id where q.event_id=p_event and q.device_id=p_device and q.claim_id=p_claim and q.state='sending' and q.lease_until>now() and e.expires_at>now() and e.resolved_at is null and d.revoked_at is null and d.user_id=e.user_id and d.session_id=q.session_id and public.ikey_wp_session(d.user_id,d.session_id) and (e.kind<>'unlock' or public.ikey_wp_unlock_allowed(e.user_id,e.project_id,e.unlock_type)) and(e.kind='test' or (d.verified_at is not null and exists(select 1 from public.ikey_wp_settings where singleton and enabled))))
$$;
create or replace function public.ikey_wp_prepare() returns integer
 language plpgsql set search_path=pg_catalog,public as $$
declare r public.ikey_wp_reminders%rowtype; eid uuid; n integer:=0; ttl interval; anchor timestamptz; seed integer; rid uuid; a integer; msg text; copies text[];
begin
 update public.ikey_wp_settings set last_tick=now() where singleton;
 update public.ikey_wp_deliveries d set state='expired',updated_at=now() from public.ikey_wp_events e where e.id=d.event_id and e.expires_at<=now() and d.state in ('queued','sending');
 update public.ikey_wp_deliveries d set state='cancelled',updated_at=now() from public.ikey_wp_events e where e.id=d.event_id and e.resolved_at is not null and d.state in ('queued','sending');
 update public.ikey_wp_deliveries set state='failed',result_code='lease_exhausted',updated_at=now() where state='sending' and lease_until<=now() and tries>=3;
 if not exists(select 1 from public.ikey_wp_settings where singleton and enabled) then return 0;end if;
 update public.ikey_wp_deliveries d set state='cancelled',updated_at=now() from public.ikey_wp_events e where d.event_id=e.id and e.kind='unlock' and d.state in ('queued','sending') and not public.ikey_wp_unlock_allowed(e.user_id,e.project_id,e.unlock_type);
 perform public.ikey_wp_prepare_unlock();
 for r in select rem.* from public.ikey_wp_reminders rem where rem.enabled and rem.due_at<=now() and (coalesce(rem.anchor_at,rem.due_at)+case when rem.kind='wake' then interval '30 minutes' else interval '60 minutes' end<=now() or rem.attempt>=6 or exists(select 1 from public.ikey_wp_devices d where d.user_id=rem.user_id and d.revoked_at is null and d.verified_at is not null and public.ikey_wp_session(d.user_id,d.session_id))) order by rem.due_at limit 25 for update of rem skip locked loop
  ttl:=case when r.kind='wake' then interval '30 minutes' else interval '60 minutes' end;
  anchor:=coalesce(r.anchor_at,r.due_at);
  if anchor+ttl<=now() or r.attempt>=6 then
   update public.ikey_wp_events set resolved_at=now() where user_id=r.user_id and kind=r.kind and run_id=r.run_id and resolved_at is null;
   perform public.ikey_wp_advance(r.user_id,r.kind,r.version);continue;
  end if;
  if not exists(select 1 from public.ikey_wp_devices d where d.user_id=r.user_id and d.revoked_at is null and d.verified_at is not null and public.ikey_wp_session(d.user_id,d.session_id)) then continue;end if;
  rid:=coalesce(r.run_id,gen_random_uuid());seed:=case when r.run_id is null then floor(random()*100000)::integer else r.joke_seed end;a:=r.attempt+1;
  select messages into copies from public.ikey_wp_templates where kind=r.kind;
  msg:=copies[(seed+a-1)%cardinality(copies)+1];
  -- Retire preceding attempts so stale buttons cannot confirm a different challenge.
  update public.ikey_wp_events set resolved_at=now() where user_id=r.user_id and kind=r.kind and run_id=rid and resolved_at is null;
  insert into public.ikey_wp_events(user_id,kind,run_id,attempt,title,body,expires_at)
  values(r.user_id,r.kind,rid,a,case when r.kind='wake' then '🌅 起床啦！' else '🌙 晚安' end,msg,anchor+ttl) returning id into eid;
  insert into public.ikey_wp_deliveries(event_id,device_id,session_id)
  select eid,d.id,d.session_id from public.ikey_wp_devices d where d.user_id=r.user_id and d.revoked_at is null and d.verified_at is not null and public.ikey_wp_session(d.user_id,d.session_id);
  if r.kind='wake' then update public.ikey_wp_reminders set run_id=rid,anchor_at=anchor,joke_seed=seed,attempt=a,due_at=least(anchor+ttl,now()+interval '5 minutes'),updated_at=now() where user_id=r.user_id and kind=r.kind;
  else perform public.ikey_wp_advance(r.user_id,r.kind,r.version);end if;
  n:=n+1;
 end loop;
 return n;
end $$;
create or replace function public.ikey_wp_subscribe(p_user text,p_session text,p_endpoint text,p_p256dh text,p_auth text,p_label text) returns jsonb
 language plpgsql set search_path=pg_catalog,public as $$
declare d public.ikey_wp_devices%rowtype;
begin
 if not public.ikey_wp_session(p_user,p_session) then return null; end if;
 if p_endpoint is null or length(p_endpoint)>2048 or length(p_p256dh)<>87 or length(p_auth)<>22 then return null; end if;
 perform pg_advisory_xact_lock(hashtextextended('wp-sub:'||p_user,0));
 if (select count(*) from public.ikey_wp_devices where user_id=p_user and revoked_at is null and public.ikey_wp_session(user_id,session_id))>=30
 and not exists(select 1 from public.ikey_wp_devices where endpoint=p_endpoint and user_id=p_user and revoked_at is null) then return null;end if;
 insert into public.ikey_wp_devices(user_id,session_id,endpoint,p256dh,auth_secret,label)
 values(p_user,p_session,p_endpoint,p_p256dh,p_auth,left(coalesce(p_label,'瀏覽器'),120))
 on conflict(endpoint) do update set user_id=excluded.user_id,session_id=excluded.session_id,
 p256dh=excluded.p256dh,auth_secret=excluded.auth_secret,label=excluded.label,last_seen=now(),revoked_at=null,
 verified_at=case when ikey_wp_devices.user_id=excluded.user_id
 and ikey_wp_devices.revoked_at is null and ikey_wp_devices.p256dh=excluded.p256dh and ikey_wp_devices.auth_secret=excluded.auth_secret
 then ikey_wp_devices.verified_at else null end
 where ikey_wp_devices.user_id=excluded.user_id or ikey_wp_devices.revoked_at is not null or not public.ikey_wp_session(ikey_wp_devices.user_id,ikey_wp_devices.session_id)
 returning * into d;
 if not found then return null;end if;
 return jsonb_build_object('id',d.id,'verified',d.verified_at is not null);
end $$;
create or replace function public.ikey_wp_test(p_user text,p_session text,p_device uuid) returns uuid
 language plpgsql set search_path=pg_catalog,public as $$
declare d public.ikey_wp_devices%rowtype; eid uuid; code text;
begin
 select * into d from public.ikey_wp_devices where id=p_device and user_id=p_user and session_id=p_session and revoked_at is null for update;
 if not found or not public.ikey_wp_session(p_user,p_session) then return null;end if;
 if exists(select 1 from public.ikey_wp_events where user_id=p_user and kind='test' and test_device=p_device and created_at>now()-interval '1 minute') then return null;end if;
 code:=case when d.verified_at is null then lpad(floor(random()*1000000)::integer::text,6,'0') else null end;
 insert into public.ikey_wp_events(user_id,kind,title,body,expires_at,test_device,test_code)
 values(p_user,'test','🔔 iKey 通知測試',case when code is null then '這是一則 iKey 測試通知，無須再次驗證。' else '請確認收到驗證通知。' end,now()+interval '10 minutes',p_device,code) returning id into eid;
 insert into public.ikey_wp_deliveries(event_id,device_id,session_id) values(eid,p_device,p_session);
 return eid;
end $$;
create or replace function public.ikey_wp_cleanup() returns void language plpgsql set search_path=pg_catalog,public as $$
begin
 -- Expired sessions cannot receive pushes, but a verified endpoint may be re-associated after login.
 delete from public.ikey_wp_events where created_at<now()-interval '7 days';
 delete from public.ikey_wp_line_drafts where expires_at<=now();
 delete from public.ikey_wp_devices where revoked_at<now()-interval '7 days';
end $$;
do $$ declare f record;begin
 for f in select p.oid::regprocedure as signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'ikey_wp_%' loop
 execute format('revoke all on function %s from public,anon,authenticated',f.signature);
 execute format('grant execute on function %s to service_role',f.signature);
 end loop;end $$;
commit;