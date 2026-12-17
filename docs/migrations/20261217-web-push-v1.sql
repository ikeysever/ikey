-- iKey Web Push V1.0. New, isolated tables; old LINE schedule rows retained.
begin;
create table public.ikey_wp_devices(
 id uuid primary key default gen_random_uuid(), user_id text not null, session_id text not null,
 endpoint text not null unique check(length(endpoint)<=2048), p256dh text not null, auth_secret text not null,
 label text not null default '瀏覽器', created_at timestamptz not null default now(),
 last_seen timestamptz not null default now(), verified_at timestamptz, revoked_at timestamptz
);
create index ikey_wp_devices_user_idx on public.ikey_wp_devices(user_id) where revoked_at is null;
create table public.ikey_wp_reminders(
 user_id text not null, kind text not null check(kind in ('wake','sleep')),
 local_time text not null check(local_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
 days smallint[] not null check(cardinality(days)<=7 and days<@array[0,1,2,3,4,5,6]::smallint[]),
 mode text not null check(mode in ('one','alarm','math','text')),
 enabled boolean not null default true, due_at timestamptz,
 version uuid not null default gen_random_uuid(), run_id uuid, anchor_at timestamptz,
 attempt integer not null default 0 check(attempt between 0 and 6),
 joke_seed integer not null default 0, snoozed_attempt integer not null default 0,
 updated_at timestamptz not null default now(), primary key(user_id,kind),
 check(kind='wake' or mode='one')
);
create index ikey_wp_due_idx on public.ikey_wp_reminders(due_at) where enabled;
create table public.ikey_wp_events(
 id uuid primary key default gen_random_uuid(), user_id text not null,
 kind text not null check(kind in ('wake','sleep','test')),
 run_id uuid, attempt integer not null default 1, title text not null, body text not null,
 created_at timestamptz not null default now(), expires_at timestamptz not null,
 read_at timestamptz, resolved_at timestamptz, test_device uuid, test_code text,
 unique(user_id,kind,run_id,attempt)
);
create index ikey_wp_events_user_idx on public.ikey_wp_events(user_id,created_at desc);
create table public.ikey_wp_deliveries(
 event_id uuid not null references public.ikey_wp_events(id) on delete cascade,
 device_id uuid not null references public.ikey_wp_devices(id) on delete cascade,
 session_id text not null, state text not null default 'queued' check(state in ('queued','sending','accepted','failed','expired','cancelled')),
 tries integer not null default 0, retry_at timestamptz not null default now(),
 lease_until timestamptz, claim_id uuid, result_code text, updated_at timestamptz not null default now(),
 primary key(event_id,device_id)
);
create index ikey_wp_delivery_idx on public.ikey_wp_deliveries(retry_at) where state in ('queued','sending');
create table public.ikey_wp_settings(
 singleton boolean primary key default true check(singleton), enabled boolean not null default false,
 last_tick timestamptz, updated_at timestamptz not null default now()
);
insert into public.ikey_wp_settings(singleton) values(true);
create table public.ikey_wp_line_drafts(user_id text primary key,draft jsonb not null,expires_at timestamptz not null);
create table public.ikey_wp_templates(kind text primary key check(kind in ('wake','sleep')),messages text[] not null check(cardinality(messages) between 1 and 30));
insert into public.ikey_wp_templates values('wake',array['早安！你的被窩拒絕釋放使用者。','鑰匙都比你早上班了！','iKey 偵測到疑似賴床事件。','床鋪不是鑰匙倉庫，請勿長期占用。','早餐可能要申請延期了。','你的開機程序還在載入嗎？']),('sleep',array['今天辛苦了，剩下的事情交給明天吧。','你值得好好休息。','願你今晚安心入睡。','晚安，明天見！']);
create table public.ikey_wp_audit(
 id uuid primary key default gen_random_uuid(), actor text not null, action text not null,
 target text, created_at timestamptz not null default now()
);
-- All app data is accessed through iKey's authenticated backend, never by anon/authenticated direct Data API.
do $$ declare t text; begin
 foreach t in array array['ikey_wp_devices','ikey_wp_reminders','ikey_wp_events','ikey_wp_deliveries','ikey_wp_settings','ikey_wp_audit','ikey_wp_line_drafts','ikey_wp_templates'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on table public.%I from public,anon,authenticated',t);
 execute format('grant select,insert,update,delete on table public.%I to service_role',t);
 end loop;
end $$;
create function public.ikey_wp_time(p_value text) returns timestamptz
 language plpgsql stable set search_path=pg_catalog as $$
begin return nullif(p_value,'')::timestamptz; exception when others then return null; end $$;
create function public.ikey_wp_session(p_user text,p_session text) returns boolean
 language sql stable set search_path=pg_catalog,public as $$
 select exists(select 1 from public.auth_sessions s join public.gen3_users u on u.user_id=s.user_id
 where s.user_id=p_user and s.session_id=p_session and coalesce(s.revoked_at,'')=''
 and public.ikey_wp_time(s.expires_at)>now()
 and (u.account_status='active' or (u.account_status='temporarily_locked' and public.ikey_wp_time(u.locked_until)<=now())))
$$;
create function public.ikey_wp_device_list(p_user text,p_limit integer) returns table(id uuid,user_id text,session_id text,label text,created_at timestamptz,last_seen timestamptz,verified_at timestamptz,revoked_at timestamptz,valid boolean,username text)
 language sql stable set search_path=pg_catalog,public as $$
 select d.id,d.user_id,d.session_id,d.label,d.created_at,d.last_seen,d.verified_at,d.revoked_at,d.revoked_at is null and public.ikey_wp_session(d.user_id,d.session_id),u.username from public.ikey_wp_devices d left join public.gen3_users u on u.user_id=d.user_id where p_user is null or d.user_id=p_user order by d.last_seen desc limit least(greatest(p_limit,1),200)
$$;
create function public.ikey_wp_next(p_time text,p_days smallint[],p_after timestamptz) returns timestamptz
 language sql stable set search_path=pg_catalog as $$
 select min((d::date+p_time::time) at time zone 'Asia/Taipei')
 from generate_series((p_after at time zone 'Asia/Taipei')::date,(p_after at time zone 'Asia/Taipei')::date+7,interval '1 day') d
 where extract(dow from d)::smallint=any(p_days) and ((d::date+p_time::time) at time zone 'Asia/Taipei')>p_after
$$;
-- Migrate only uniquely bound accounts. Do not copy legacy delivery state or modify the source.
insert into public.ikey_wp_reminders(user_id,kind,local_time,days,mode,enabled,due_at)
select b.user_id,r.kind,r.local_time,r.days,r.mode,
 r.enabled and (cardinality(r.days)>0 or coalesce(r.due_at>now()-case when r.kind='wake' then interval '30 minutes' else interval '60 minutes' end,false)),
 case when r.enabled and cardinality(r.days)>0 and (r.due_at is null or r.due_at<now()) then public.ikey_wp_next(r.local_time,r.days,now()) else r.due_at end
from public.ikey_egg_reminders r join public.line_bindings b on b.line_user_id=r.line_id and b.status='bound'
join public.gen3_users u on u.user_id=b.user_id
where (select count(*) from public.line_bindings bx where bx.line_user_id=r.line_id and bx.status='bound')=1
and (select count(*) from public.line_bindings bx where bx.user_id=b.user_id and bx.status='bound')=1
on conflict(user_id,kind) do nothing;
create function public.ikey_wp_subscribe(p_user text,p_session text,p_endpoint text,p_p256dh text,p_auth text,p_label text) returns jsonb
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
 verified_at=case when ikey_wp_devices.user_id=excluded.user_id and ikey_wp_devices.session_id=excluded.session_id
 and ikey_wp_devices.revoked_at is null and ikey_wp_devices.p256dh=excluded.p256dh and ikey_wp_devices.auth_secret=excluded.auth_secret
 then ikey_wp_devices.verified_at else null end
 where ikey_wp_devices.user_id=excluded.user_id or ikey_wp_devices.revoked_at is not null or not public.ikey_wp_session(ikey_wp_devices.user_id,ikey_wp_devices.session_id)
 returning * into d;
 if not found then return null;end if;
 return jsonb_build_object('id',d.id,'verified',d.verified_at is not null);
end $$;
create function public.ikey_wp_test(p_user text,p_session text,p_device uuid) returns uuid
 language plpgsql set search_path=pg_catalog,public as $$
declare d public.ikey_wp_devices%rowtype; eid uuid; code text;
begin
 select * into d from public.ikey_wp_devices where id=p_device and user_id=p_user and session_id=p_session and revoked_at is null for update;
 if not found or not public.ikey_wp_session(p_user,p_session) then return null;end if;
 if exists(select 1 from public.ikey_wp_events where user_id=p_user and kind='test' and test_device=p_device and created_at>now()-interval '1 minute') then return null;end if;
 code:=lpad(floor(random()*1000000)::integer::text,6,'0');
 insert into public.ikey_wp_events(user_id,kind,title,body,expires_at,test_device,test_code)
 values(p_user,'test','🔔 iKey 通知測試','請確認收到測試通知。',now()+interval '10 minutes',p_device,code) returning id into eid;
 insert into public.ikey_wp_deliveries(event_id,device_id,session_id) values(eid,p_device,p_session);
 return eid;
end $$;
create function public.ikey_wp_verify(p_user text,p_session text,p_device uuid,p_event uuid,p_code text) returns boolean
 language plpgsql set search_path=pg_catalog,public as $$
begin
 if not public.ikey_wp_session(p_user,p_session) then return false; end if;
 if not exists(select 1 from public.ikey_wp_events e join public.ikey_wp_deliveries d on d.event_id=e.id where e.id=p_event and e.user_id=p_user and e.kind='test' and e.test_device=p_device and e.expires_at>now() and e.test_code=p_code and d.device_id=p_device and d.session_id=p_session and d.state='accepted') then return false;end if;
 update public.ikey_wp_devices set verified_at=now(),last_seen=now() where id=p_device and user_id=p_user and session_id=p_session and revoked_at is null;
 if not found then return false;end if;
 update public.ikey_wp_events set read_at=now(),resolved_at=now() where id=p_event;
 return true;
end $$;
create function public.ikey_wp_advance(p_user text,p_kind text,p_version uuid) returns void
 language sql set search_path=pg_catalog,public as $$
 update public.ikey_wp_reminders set due_at=public.ikey_wp_next(local_time,days,now()),enabled=cardinality(days)>0,run_id=null,anchor_at=null,attempt=0,snoozed_attempt=0,updated_at=now()
 where user_id=p_user and kind=p_kind and version=p_version
$$;
create function public.ikey_wp_save(p_user text,p_kind text,p_time text,p_days smallint[],p_mode text,p_due timestamptz,p_version uuid) returns boolean
 language plpgsql set search_path=pg_catalog,public as $$
declare r public.ikey_wp_reminders%rowtype; due timestamptz;
begin
 if p_kind not in ('wake','sleep') or p_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or p_days is null or cardinality(p_days)>7 or not(p_days<@array[0,1,2,3,4,5,6]::smallint[]) or p_mode not in ('one','alarm','math','text') or (p_kind='sleep' and p_mode<>'one') then return false;end if;
 due:=case when cardinality(p_days)=0 then p_due else public.ikey_wp_next(p_time,p_days,now()) end;
 if due is null or due<=now() or due>now()+interval '366 days' or to_char(due at time zone 'Asia/Taipei','HH24:MI')<>p_time then return false;end if;
 perform pg_advisory_xact_lock(hashtextextended('wp-rem:'||p_user||':'||p_kind,0));
 select * into r from public.ikey_wp_reminders where user_id=p_user and kind=p_kind for update;
 if found and p_version is distinct from r.version or not found and p_version is not null then return false;end if;
 update public.ikey_wp_events set resolved_at=now() where user_id=p_user and kind=p_kind and resolved_at is null;
 insert into public.ikey_wp_reminders(user_id,kind,local_time,days,mode,due_at)
 values(p_user,p_kind,p_time,p_days,p_mode,due)
 on conflict(user_id,kind) do update set local_time=excluded.local_time,days=excluded.days,mode=excluded.mode,enabled=true,due_at=excluded.due_at,version=gen_random_uuid(),run_id=null,anchor_at=null,attempt=0,snoozed_attempt=0,updated_at=now();
 return true;
end $$;
create function public.ikey_wp_control(p_user text,p_kind text,p_version uuid,p_action text,p_run uuid,p_attempt integer,p_answer text) returns boolean
 language plpgsql set search_path=pg_catalog,public as $$
declare r public.ikey_wp_reminders%rowtype; due timestamptz;
begin
 select * into r from public.ikey_wp_reminders where user_id=p_user and kind=p_kind and version=p_version for update;
 if not found then return false;end if;
 if p_action in ('delete','pause','resume') then
  if p_action='delete' then delete from public.ikey_wp_reminders where user_id=p_user and kind=p_kind;
  elsif p_action='pause' then update public.ikey_wp_reminders set enabled=false,version=gen_random_uuid(),run_id=null,anchor_at=null,attempt=0,snoozed_attempt=0,updated_at=now() where user_id=p_user and kind=p_kind;
  else
   due:=case when cardinality(r.days)=0 then r.due_at else public.ikey_wp_next(r.local_time,r.days,now()) end;
   if r.enabled or due is null or due<=now() then return false;end if;
   update public.ikey_wp_reminders set enabled=true,due_at=due,version=gen_random_uuid(),updated_at=now() where user_id=p_user and kind=p_kind;
  end if;
 elsif p_kind='wake' and r.enabled and r.run_id is not null and p_run=r.run_id and p_attempt=r.attempt and r.anchor_at>now()-interval '30 minutes' then
  if p_action='snooze' then
   if r.mode<>'alarm' or r.attempt>=6 or p_attempt is distinct from r.attempt or r.snoozed_attempt=r.attempt then return false;end if;
   update public.ikey_wp_reminders set due_at=greatest(due_at,now()+interval '5 minutes'),snoozed_attempt=r.attempt,updated_at=now() where user_id=p_user and kind=p_kind;
  elsif p_action='cancel' or (p_action='confirm' and r.mode in ('one','alarm')) or
   (p_action='answer' and r.mode='math' and p_attempt=r.attempt and p_answer=(3+(r.joke_seed+r.attempt)%8+(r.joke_seed+r.attempt*3)%8)::text) or
   (p_action='answer' and r.mode='text' and p_attempt=r.attempt and p_answer=left(r.run_id::text,6)) then
   perform public.ikey_wp_advance(p_user,p_kind,p_version);
  else return false;end if;
 else return false;end if;
 update public.ikey_wp_events set resolved_at=now(),read_at=coalesce(read_at,now()) where user_id=p_user and kind=p_kind and resolved_at is null;
 update public.ikey_wp_deliveries d set state='cancelled',updated_at=now() from public.ikey_wp_events e where e.id=d.event_id and e.user_id=p_user and e.kind=p_kind and e.resolved_at is not null and d.state in ('queued','sending');
 return true;
end $$;
create function public.ikey_wp_prepare() returns integer
 language plpgsql set search_path=pg_catalog,public as $$
declare r public.ikey_wp_reminders%rowtype; eid uuid; n integer:=0; ttl interval; anchor timestamptz; seed integer; rid uuid; a integer; msg text; copies text[];
begin
 update public.ikey_wp_settings set last_tick=now() where singleton;
 update public.ikey_wp_deliveries d set state='expired',updated_at=now() from public.ikey_wp_events e where e.id=d.event_id and e.expires_at<=now() and d.state in ('queued','sending');
 update public.ikey_wp_deliveries d set state='cancelled',updated_at=now() from public.ikey_wp_events e where e.id=d.event_id and e.resolved_at is not null and d.state in ('queued','sending');
 update public.ikey_wp_deliveries set state='failed',result_code='lease_exhausted',updated_at=now() where state='sending' and lease_until<=now() and tries>=3;
 if not exists(select 1 from public.ikey_wp_settings where singleton and enabled) then return 0;end if;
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
create function public.ikey_wp_claim() returns table(event_id uuid,device_id uuid,claim_id uuid,endpoint text,p256dh text,auth_secret text,title text,body text,kind text,expires_at timestamptz,attempt integer,test_code text,mode text,run_id uuid)
 language plpgsql set search_path=pg_catalog,public as $$
begin
 -- Bounded batch, no accepted-delivery retries; a lease prevents concurrent senders.
 return query with picked as (
 select q.event_id,q.device_id from public.ikey_wp_deliveries q join public.ikey_wp_events e on e.id=q.event_id
 join public.ikey_wp_devices d on d.id=q.device_id
 where (q.state='queued' or(q.state='sending' and q.lease_until<=now())) and q.retry_at<=now() and q.tries<3
 and e.expires_at>now() and e.resolved_at is null and d.revoked_at is null and d.user_id=e.user_id and d.session_id=q.session_id
 and public.ikey_wp_session(d.user_id,d.session_id) and (e.kind='test' or (d.verified_at is not null and exists(select 1 from public.ikey_wp_settings where singleton and enabled)))
 order by q.retry_at limit 20 for update of q skip locked
 ), claimed as (
 update public.ikey_wp_deliveries q set state='sending',tries=q.tries+1,lease_until=now()+interval '90 seconds',claim_id=gen_random_uuid(),updated_at=now()
 from picked p where q.event_id=p.event_id and q.device_id=p.device_id returning q.*
 )
 select q.event_id,q.device_id,q.claim_id,d.endpoint,d.p256dh,d.auth_secret,e.title,e.body,e.kind,e.expires_at,e.attempt,e.test_code,coalesce(r.mode,'one'),e.run_id
 from claimed q join public.ikey_wp_events e on e.id=q.event_id join public.ikey_wp_devices d on d.id=q.device_id left join public.ikey_wp_reminders r on r.user_id=e.user_id and r.kind=e.kind and r.run_id=e.run_id;
end $$;
create function public.ikey_wp_ready(p_event uuid,p_device uuid,p_claim uuid) returns boolean
 language sql stable set search_path=pg_catalog,public as $$
 select exists(select 1 from public.ikey_wp_deliveries q join public.ikey_wp_events e on e.id=q.event_id join public.ikey_wp_devices d on d.id=q.device_id where q.event_id=p_event and q.device_id=p_device and q.claim_id=p_claim and q.state='sending' and q.lease_until>now() and e.expires_at>now() and e.resolved_at is null and d.revoked_at is null and d.user_id=e.user_id and d.session_id=q.session_id and public.ikey_wp_session(d.user_id,d.session_id) and(e.kind='test' or (d.verified_at is not null and exists(select 1 from public.ikey_wp_settings where singleton and enabled))))
$$;
create function public.ikey_wp_finish(p_event uuid,p_device uuid,p_claim uuid,p_result text,p_code text) returns boolean
 language plpgsql set search_path=pg_catalog,public as $$
declare q public.ikey_wp_deliveries%rowtype;
begin
 select * into q from public.ikey_wp_deliveries where event_id=p_event and device_id=p_device and claim_id=p_claim and state='sending' for update;
 if not found then return false;end if;
 update public.ikey_wp_deliveries set state=case when p_result='accepted' then 'accepted' when p_result='retry' and q.tries<3 then 'queued' when p_result='cancelled' then 'cancelled' else 'failed' end,
 retry_at=now()+make_interval(secs=>least(300,30*q.tries)),lease_until=null,result_code=left(p_code,40),updated_at=now()
 where event_id=p_event and device_id=p_device;
 if p_result='gone' then update public.ikey_wp_devices set revoked_at=now() where id=p_device and session_id=q.session_id;end if;
 return true;
end $$;
create function public.ikey_wp_cleanup() returns void language plpgsql set search_path=pg_catalog,public as $$
begin
 update public.ikey_wp_devices set revoked_at=now() where revoked_at is null and not public.ikey_wp_session(user_id,session_id);
 delete from public.ikey_wp_events where created_at<now()-interval '7 days';
 delete from public.ikey_wp_line_drafts where expires_at<=now();
 delete from public.ikey_wp_devices where revoked_at<now()-interval '7 days';
end $$;
do $$ declare f record; begin
 for f in select p.oid::regprocedure as signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'ikey_wp_%' loop
 execute format('revoke all on function %s from public,anon,authenticated',f.signature);
 execute format('grant execute on function %s to service_role',f.signature);
 end loop;
end $$;
commit;
