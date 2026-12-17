begin;
create table public.ikey_egg_contacts(
 line_id text primary key check(line_id ~ '^U[0-9a-fA-F]{32}$'),
 last_message text not null default '' check(length(last_message)<=160),
 last_seen timestamptz not null default now(),
 blocked boolean not null default false,
 draft jsonb,
 draft_expires timestamptz
);
insert into public.ikey_egg_contacts(line_id,last_message)
 select distinct line_id,'（既有彩蛋提醒）' from public.ikey_egg_reminders on conflict do nothing;
create table public.ikey_egg_admin_audit(
 id uuid primary key,
 actor_id text not null,
 line_id text not null,
 action text not null check(action in ('test','edit','pause','resume')),
 result text not null,
 created_at timestamptz not null default now()
);
create index on public.ikey_egg_admin_audit(line_id,created_at desc);
alter table public.ikey_egg_contacts enable row level security;
alter table public.ikey_egg_admin_audit enable row level security;
revoke all on public.ikey_egg_contacts,public.ikey_egg_admin_audit from public,anon,authenticated;
grant select,insert,update,delete on public.ikey_egg_contacts,public.ikey_egg_admin_audit to service_role;
create or replace function public.ikey_egg_contact(p_line text,p_message text,p_seen timestamptz,p_blocked boolean)
returns boolean language plpgsql set search_path=pg_catalog,public as $$
begin
 if p_line !~ '^U[0-9a-fA-F]{32}$' or p_seen is null then return false;end if;
 insert into public.ikey_egg_contacts(line_id,last_message,last_seen,blocked) values(p_line,left(coalesce(p_message,''),160),p_seen,p_blocked)
 on conflict(line_id) do update set last_message=case when p_message is null then ikey_egg_contacts.last_message else left(p_message,160) end,last_seen=excluded.last_seen,blocked=excluded.blocked,
 draft=case when p_blocked then null else ikey_egg_contacts.draft end,draft_expires=case when p_blocked then null else ikey_egg_contacts.draft_expires end
 where ikey_egg_contacts.last_seen<=excluded.last_seen;
 return true;
end $$;
create or replace function public.ikey_egg_draft(p_line text,p_draft jsonb,p_expires timestamptz)
returns boolean language plpgsql set search_path=pg_catalog,public as $$
begin
 if p_line !~ '^U[0-9a-fA-F]{32}$' or (p_draft is not null and (p_expires is null or p_expires>now()+interval '15 minutes' or length(p_draft::text)>2000)) then return false;end if;
 update public.ikey_egg_contacts set draft=p_draft,draft_expires=p_expires where line_id=p_line and not blocked;
 return found;
end $$;
create or replace function public.ikey_egg_admin_users(p_offset integer)
returns table(line_id text,last_message text,last_seen timestamptz,blocked boolean,username text,reminders jsonb)
language sql stable set search_path=pg_catalog,public as $$
 select c.line_id,c.last_message,c.last_seen,c.blocked,u.username::text,
 coalesce((select jsonb_agg(jsonb_build_object('kind',r.kind,'local_time',r.local_time,'days',r.days,'mode',r.mode,'enabled',r.enabled,'due_at',r.due_at,'version',r.version) order by r.kind) from public.ikey_egg_reminders r where r.line_id=c.line_id),'[]'::jsonb)
 from public.ikey_egg_contacts c
 left join lateral (select gu.username from public.line_bindings b join public.gen3_users gu on gu.user_id=b.user_id where b.line_user_id=c.line_id and b.status='bound' limit 1) u on true
 order by c.last_seen desc,c.line_id limit 51 offset greatest(coalesce(p_offset,0),0)
$$;
create or replace function public.ikey_egg_admin_edit(p_actor text,p_line text,p_kind text,p_version bigint,p_time text,p_days smallint[],p_mode text,p_due timestamptz,p_request uuid)
returns boolean language plpgsql set search_path=pg_catalog,public as $$
declare r public.ikey_egg_reminders%rowtype;
begin
 if not exists(select 1 from public.ikey_egg_contacts where line_id=p_line and not blocked) then return false;end if;
 select * into r from public.ikey_egg_reminders where line_id=p_line and kind=p_kind and version=p_version for update;
 if not found then return false;end if;
 if not public.ikey_egg_save(p_line,p_kind,p_time,p_days,p_mode,p_due,p_request) then return false;end if;
 -- Editing a paused schedule must not silently enable it.
 if not r.enabled then update public.ikey_egg_reminders set enabled=false where line_id=p_line and kind=p_kind;end if;
 insert into public.ikey_egg_admin_audit(id,actor_id,line_id,action,result) values(p_request,p_actor,p_line,'edit','saved');
 return true;
end $$;
create or replace function public.ikey_egg_admin_control(p_actor text,p_line text,p_kind text,p_version bigint,p_action text,p_request uuid)
returns boolean language plpgsql set search_path=pg_catalog,public as $$
begin
 if p_action not in ('pause','resume') or not exists(select 1 from public.ikey_egg_contacts where line_id=p_line and (not blocked or p_action='pause')) then return false;end if;
 if not public.ikey_egg_control(p_line,p_kind,p_action,p_version,null,null,null) then return false;end if;
 insert into public.ikey_egg_admin_audit(id,actor_id,line_id,action,result) values(p_request,p_actor,p_line,p_action,'saved');
 return true;
end $$;
create or replace function public.ikey_egg_admin_reserve(p_actor text,p_line text,p_request uuid,p_cap integer)
returns boolean language plpgsql set search_path=pg_catalog,public as $$
declare n integer;
begin
 if p_cap is null or p_cap<1 or not exists(select 1 from public.ikey_egg_contacts where line_id=p_line and not blocked) then return false;end if;
 perform pg_advisory_xact_lock(381799102);
 if exists(select 1 from public.ikey_egg_admin_audit where id=p_request or (line_id=p_line and action='test' and created_at>now()-interval '60 seconds')) then return false;end if;
 select count(*) into n from public.ikey_egg_delivery_budget where reserved_at>=date_trunc('month',now() at time zone 'Asia/Taipei') at time zone 'Asia/Taipei';
 if n>=least(p_cap,100) then return false;end if;
 insert into public.ikey_egg_delivery_budget(delivery_id) values(p_request);
 insert into public.ikey_egg_admin_audit(id,actor_id,line_id,action,result) values(p_request,p_actor,p_line,'test','reserved');
 return true;
end $$;
create or replace function public.ikey_egg_admin_result(p_request uuid,p_result text)
returns boolean language plpgsql set search_path=pg_catalog,public as $$
begin
 if p_result not in ('accepted','rejected','unknown') then return false;end if;
 update public.ikey_egg_admin_audit set result=p_result where id=p_request and action='test' and result='reserved';
 return found;
end $$;
do $$declare f record;begin
 for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('ikey_egg_contact','ikey_egg_draft','ikey_egg_admin_users','ikey_egg_admin_edit','ikey_egg_admin_control','ikey_egg_admin_reserve','ikey_egg_admin_result') loop
 execute format('revoke all on function %s from public,anon,authenticated',f.sig);
 execute format('grant execute on function %s to service_role',f.sig);
 end loop;
end $$;
commit;