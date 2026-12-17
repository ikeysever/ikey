-- Isolated LINE reminder storage. No changes to iKey business tables.
begin;
create sequence if not exists public.ikey_egg_version_seq;
create table if not exists public.ikey_egg_reminders (
 line_id text not null check(line_id ~ '^U[0-9a-fA-F]{32}$'),
 kind text not null check(kind in ('wake','sleep')),
 local_time text not null check(local_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
 days smallint[] not null check(cardinality(days)<=7 and days <@ array[0,1,2,3,4,5,6]::smallint[]),
 mode text not null check(mode in ('one','alarm','math','text')),
 enabled boolean not null default true,
 due_at timestamptz,
 version bigint not null default nextval('public.ikey_egg_version_seq'),
 last_request uuid not null,
 run_id uuid,
 anchor_at timestamptz,
 attempt integer not null default 0 check(attempt between 0 and 6),
 joke_seed integer not null default 0,
 snoozed_attempt integer not null default 0,
 delivery_id uuid,
 lease_until timestamptz,
 primary key(line_id,kind),
 check(kind='wake' or mode='one')
);
create index if not exists ikey_egg_due_idx on public.ikey_egg_reminders(due_at) where enabled;
create table if not exists public.ikey_egg_delivery_budget(
 delivery_id uuid primary key,
 reserved_at timestamptz not null default now()
);
create index if not exists ikey_egg_budget_idx on public.ikey_egg_delivery_budget(reserved_at);
alter table public.ikey_egg_reminders enable row level security;
alter table public.ikey_egg_delivery_budget enable row level security;
revoke all on public.ikey_egg_reminders,public.ikey_egg_delivery_budget from public,anon,authenticated;
revoke all on sequence public.ikey_egg_version_seq from public,anon,authenticated;
grant select,insert,update,delete on public.ikey_egg_reminders,public.ikey_egg_delivery_budget to service_role;
grant usage,select on sequence public.ikey_egg_version_seq to service_role;

create or replace function public.ikey_egg_next(p_time text,p_days smallint[],p_after timestamptz)
returns timestamptz language sql stable set search_path=pg_catalog as $$
 select min((d::date + p_time::time) at time zone 'Asia/Taipei')
 from generate_series((p_after at time zone 'Asia/Taipei')::date, (p_after at time zone 'Asia/Taipei')::date+7, interval '1 day') d
 where extract(dow from d)::smallint=any(p_days)
 and ((d::date+p_time::time) at time zone 'Asia/Taipei')>p_after
$$;

create or replace function public.ikey_egg_save(p_line text,p_kind text,p_time text,p_days smallint[],p_mode text,p_due timestamptz,p_request uuid)
returns boolean language plpgsql set search_path=pg_catalog,public as $$
declare due timestamptz;
begin
 if p_line !~ '^U[0-9a-fA-F]{32}$' or p_kind not in ('wake','sleep') or p_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or p_days is null or not (p_days <@ array[0,1,2,3,4,5,6]::smallint[]) or cardinality(p_days)>7 or p_mode not in ('one','alarm','math','text') or (p_kind='sleep' and p_mode<>'one') or p_request is null then return false; end if;
 due:=case when cardinality(p_days)=0 then p_due else public.ikey_egg_next(p_time,p_days,now()) end;
 if due is null or due<=now() or due>now()+interval '366 days' or to_char(due at time zone 'Asia/Taipei','HH24:MI')<>p_time then return false; end if;
 insert into public.ikey_egg_reminders(line_id,kind,local_time,days,mode,due_at,last_request)
 values(p_line,p_kind,p_time,p_days,p_mode,due,p_request)
 on conflict(line_id,kind) do update set local_time=excluded.local_time,days=excluded.days,mode=excluded.mode,enabled=true,due_at=excluded.due_at,version=nextval('public.ikey_egg_version_seq'),last_request=excluded.last_request,run_id=null,anchor_at=null,attempt=0,joke_seed=0,snoozed_attempt=0,delivery_id=null,lease_until=null
 where ikey_egg_reminders.last_request<>excluded.last_request;
 return true;
end $$;

create or replace function public.ikey_egg_advance(p_line text,p_kind text,p_version bigint)
returns void language sql set search_path=pg_catalog,public as $$
 update public.ikey_egg_reminders set due_at=public.ikey_egg_next(local_time,days,now()),enabled=cardinality(days)>0,run_id=null,anchor_at=null,attempt=0,snoozed_attempt=0,delivery_id=null,lease_until=null where line_id=p_line and kind=p_kind and version=p_version
$$;

create or replace function public.ikey_egg_control(p_line text,p_kind text,p_action text,p_version bigint,p_run uuid,p_answer integer,p_attempt integer)
returns boolean language plpgsql set search_path=pg_catalog,public as $$
declare r public.ikey_egg_reminders%rowtype; due timestamptz;
begin
 select * into r from public.ikey_egg_reminders where line_id=p_line and kind=p_kind and version=p_version for update;
 if not found then return false; end if;
 if p_action='delete' then delete from public.ikey_egg_reminders where line_id=p_line and kind=p_kind and version=p_version; return true; end if;
 if p_action='pause' then
 update public.ikey_egg_reminders set enabled=false,version=nextval('public.ikey_egg_version_seq'),run_id=null,anchor_at=null,attempt=0,snoozed_attempt=0,delivery_id=null,lease_until=null where line_id=p_line and kind=p_kind; return true;
 end if;
 if p_action='resume' then
 if r.enabled then return false; end if;
 due:=case when cardinality(r.days)=0 then r.due_at else public.ikey_egg_next(r.local_time,r.days,now()) end;
 if due is null or due<=now() then return false; end if;
 update public.ikey_egg_reminders set enabled=true,due_at=due,version=nextval('public.ikey_egg_version_seq') where line_id=p_line and kind=p_kind; return true;
 end if;
 if p_kind<>'wake' or not r.enabled or r.run_id is null or p_run is distinct from r.run_id then return false; end if;
 if p_action='snooze' then
 if r.mode<>'alarm' or r.attempt>=6 or r.delivery_id is not null or r.attempt=0 or p_attempt is distinct from r.attempt or r.snoozed_attempt=r.attempt then return false; end if;
 update public.ikey_egg_reminders set due_at=greatest(due_at,now()+interval '5 minutes'),snoozed_attempt=r.attempt where line_id=p_line and kind=p_kind; return true;
 end if;
 if p_action='answer' then
 if r.mode<>'math' or p_attempt is distinct from r.attempt or p_answer is distinct from 3+(r.joke_seed+r.attempt)%8+(r.joke_seed+r.attempt*3)%8 then return false; end if;
 elsif p_action='text' then if r.mode<>'text' then return false; end if;
 elsif p_action<>'stop' then return false;
 end if;
 perform public.ikey_egg_advance(p_line,p_kind,p_version);
 return true;
end $$;

-- Atomic claim; one reservation per distinct delivery. Retrying never creates a new retry key.
create or replace function public.ikey_egg_claim(p_cap integer,p_remaining integer)
returns setof public.ikey_egg_reminders language plpgsql set search_path=pg_catalog,public as $$
declare r public.ikey_egg_reminders%rowtype; n integer; cap integer; month_start timestamptz;
begin
 if p_cap is null or p_remaining is null or p_cap<1 or p_remaining<1 then return; end if;
 cap:=least(p_cap,100);
 perform pg_advisory_xact_lock(381799102);
 month_start:=date_trunc('month',now() at time zone 'Asia/Taipei') at time zone 'Asia/Taipei';
 delete from public.ikey_egg_delivery_budget where reserved_at<now()-interval '62 days';
 select count(*) into n from public.ikey_egg_delivery_budget where reserved_at>=month_start;
 for r in select * from public.ikey_egg_reminders where enabled and due_at<=now() and (lease_until is null or lease_until<=now()) order by due_at limit 20 for update skip locked loop
  if r.due_at<now()-interval '3 minutes' then perform public.ikey_egg_advance(r.line_id,r.kind,r.version); continue; end if;
  if p_remaining<=0 then exit; end if;
  if r.delivery_id is null then
   if n>=cap then continue; end if;
   if r.attempt>=6 then perform public.ikey_egg_advance(r.line_id,r.kind,r.version);continue;end if;
   if r.run_id is null then r.run_id:=gen_random_uuid();r.anchor_at:=r.due_at;r.joke_seed:=floor(random()*100000)::integer;end if;
   r.attempt:=r.attempt+1;r.delivery_id:=gen_random_uuid();
   insert into public.ikey_egg_delivery_budget(delivery_id) values(r.delivery_id);
   n:=n+1;
  end if;
  update public.ikey_egg_reminders set run_id=r.run_id,anchor_at=r.anchor_at,joke_seed=r.joke_seed,attempt=r.attempt,delivery_id=r.delivery_id,lease_until=now()+interval '45 seconds' where line_id=r.line_id and kind=r.kind returning * into r;
  p_remaining:=p_remaining-1;return next r;
 end loop;
end $$;

create or replace function public.ikey_egg_finish(p_line text,p_kind text,p_version bigint,p_delivery uuid,p_result text)
returns boolean language plpgsql set search_path=pg_catalog,public as $$
declare r public.ikey_egg_reminders%rowtype;
begin
 select * into r from public.ikey_egg_reminders where line_id=p_line and kind=p_kind and version=p_version and delivery_id=p_delivery and enabled for update;
 if not found then return false;end if;
 if p_result='retry' then update public.ikey_egg_reminders set lease_until=now()+interval '45 seconds' where line_id=p_line and kind=p_kind;return true;end if;
 if p_result='accepted' and r.kind='wake' and r.attempt<6 then
 update public.ikey_egg_reminders set due_at=now()+interval '5 minutes',delivery_id=null,lease_until=null where line_id=p_line and kind=p_kind;
 elsif p_result in ('accepted','skip') then perform public.ikey_egg_advance(p_line,p_kind,p_version);
 else return false;end if;
 return true;
end $$;

-- Keep the independently scheduled worker credential in Vault, never in git or public tables.
create or replace function public.ikey_egg_provision(p_token text)
returns boolean language plpgsql set search_path=pg_catalog,public,vault as $$
declare sid uuid;
begin
 if p_token is null or length(p_token)<20 or length(p_token)>4096 then return false; end if;
 perform pg_advisory_xact_lock(381799103);
 select id into sid from vault.secrets where name='ikey_egg_line_token';
 if sid is null then perform vault.create_secret(p_token,'ikey_egg_line_token','LINE reminder worker token');else perform vault.update_secret(sid,p_token);end if;
 return true;
end $$;
create or replace function public.ikey_egg_worker_config(p_secret text)
returns text language sql stable set search_path=pg_catalog,public,vault as $$
 select decrypted_secret from vault.decrypted_secrets where name='ikey_egg_line_token'
 and exists(select 1 from vault.decrypted_secrets where name='ikey_egg_cron_secret' and decrypted_secret=p_secret and length(p_secret)>=32)
$$;

-- Functions are server-only. Invoker rights retained except for narrowly scoped Vault access,
-- which is granted only to service_role and never to anon/authenticated.
alter function public.ikey_egg_provision(text) security definer;
alter function public.ikey_egg_worker_config(text) security definer;
do $$
declare f record;
begin
 for f in select p.oid::regprocedure as signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'ikey_egg_%' loop
  execute format('revoke all on function %s from public,anon,authenticated',f.signature);
  execute format('grant execute on function %s to service_role',f.signature);
 end loop;
end $$;
commit;
