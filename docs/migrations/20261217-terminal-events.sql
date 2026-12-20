-- Opt-in terminal history; apply only after isolated validation and release review.
begin;
create table if not exists public.ikey_terminal_events (
 id text primary key check (id ~ '^[a-f0-9-]{36}:[0-9]{1,16}$'),
 occurred_at timestamptz not null,
 trace_id uuid not null,
 category text not null check (category in ('API','AUTH','UNLOCK','DEVICE','PUSH','LIFE','DB','TERMINAL','LINE')),
 level text not null check (level in ('INFO','DEBUG','WARN','ERROR')),
 command_id text,
 notification_id text,
 event jsonb not null check (jsonb_typeof(event)='object' and octet_length(event::text)<=4096 and event->>'id'=id)
);
alter table public.ikey_terminal_events enable row level security;
revoke all on table public.ikey_terminal_events from public,anon,authenticated;
grant select,insert,delete on table public.ikey_terminal_events to service_role;
create index if not exists ikey_terminal_time_idx on public.ikey_terminal_events(occurred_at desc,id desc);
create index if not exists ikey_terminal_trace_idx on public.ikey_terminal_events(trace_id,occurred_at);
create index if not exists ikey_terminal_command_idx on public.ikey_terminal_events(command_id,occurred_at) where command_id is not null;
create index if not exists ikey_terminal_notification_idx on public.ikey_terminal_events(notification_id,occurred_at) where notification_id is not null;
create or replace function public.ikey_terminal_prune() returns integer
language sql security invoker set search_path='' as $$
 with old as (select id from public.ikey_terminal_events where occurred_at < now()-interval '30 days' order by occurred_at limit 5000),
 removed as (delete from public.ikey_terminal_events t using old where t.id=old.id returning 1)
 select count(*)::integer from removed
$$;
revoke all on function public.ikey_terminal_prune() from public,anon,authenticated;
grant execute on function public.ikey_terminal_prune() to service_role;
create or replace function public.ikey_terminal_search(
 p_from timestamptz,p_to timestamptz,p_before timestamptz,p_before_id text,p_category text,p_level text,p_query text
) returns setof jsonb language sql stable security invoker set search_path='' as $$
 select e.event from public.ikey_terminal_events e
 where e.occurred_at>=greatest(p_from,now()-interval '30 days')
 and e.occurred_at<=least(p_to,now())
 and (e.occurred_at<p_before or (e.occurred_at=p_before and (p_before_id='' or e.id<p_before_id)))
 and (p_category='' or e.category=p_category)
 and (p_level='' or e.level=p_level)
 and (p_query='' or position(lower(left(p_query,120)) in lower(e.event::text))>0)
 order by e.occurred_at desc,e.id desc limit 200
$$;
revoke all on function public.ikey_terminal_search(timestamptz,timestamptz,timestamptz,text,text,text,text) from public,anon,authenticated;
grant execute on function public.ikey_terminal_search(timestamptz,timestamptz,timestamptz,text,text,text,text) to service_role;
create table if not exists public.ikey_terminal_incidents (
 id text primary key check (id ~ '^[a-f0-9]{32}$'),
 category text not null, kind text not null, route text, device_id text,
 severity text not null check (severity in ('WARN','ERROR')),
 state text not null default 'open' check (state in ('open','acknowledged','in_progress','resolved')),
 first_at timestamptz not null,last_at timestamptz not null,occurrences bigint not null default 1,
 version bigint not null default 1,last_event_id text not null
);
alter table public.ikey_terminal_incidents enable row level security;
revoke all on public.ikey_terminal_incidents from public,anon,authenticated;
grant select,insert,update,delete on public.ikey_terminal_incidents to service_role;
create index if not exists ikey_terminal_incident_time_idx on public.ikey_terminal_incidents(last_at desc);
create or replace function public.ikey_terminal_incident_capture() returns trigger
language plpgsql security invoker set search_path='' as $$
declare sig text;
begin
 if new.level not in ('WARN','ERROR') then return new; end if;
 sig:=md5(concat_ws('|',new.category,coalesce(new.event->>'kind','unknown'),coalesce(new.event->>'route',''),coalesce(new.event->>'device_id',''),coalesce(new.event->>'status',''),coalesce(new.event->>'result','')));
 insert into public.ikey_terminal_incidents(id,category,kind,route,device_id,severity,first_at,last_at,last_event_id)
 values(sig,new.category,coalesce(new.event->>'kind','unknown'),new.event->>'route',new.event->>'device_id',new.level,new.occurred_at,new.occurred_at,new.id)
 on conflict(id) do update set
  occurrences=public.ikey_terminal_incidents.occurrences+1,
  version=public.ikey_terminal_incidents.version+1,
  first_at=least(public.ikey_terminal_incidents.first_at,excluded.first_at),
  last_at=greatest(public.ikey_terminal_incidents.last_at,excluded.last_at),
  last_event_id=case when excluded.last_at>=public.ikey_terminal_incidents.last_at then excluded.last_event_id else public.ikey_terminal_incidents.last_event_id end,
  state=case when public.ikey_terminal_incidents.state='resolved' and excluded.last_at>=public.ikey_terminal_incidents.last_at then 'open' else public.ikey_terminal_incidents.state end;
 return new;
end $$;
revoke all on function public.ikey_terminal_incident_capture() from public,anon,authenticated;
grant execute on function public.ikey_terminal_incident_capture() to service_role;
drop trigger if exists ikey_terminal_incident_trigger on public.ikey_terminal_events;
create trigger ikey_terminal_incident_trigger after insert on public.ikey_terminal_events for each row execute function public.ikey_terminal_incident_capture();
create or replace function public.ikey_terminal_incidents_list(p_id text default null) returns setof jsonb
language sql stable security invoker set search_path='' as $$
 select to_jsonb(i) from public.ikey_terminal_incidents i
 where i.last_at>=now()-interval '30 days' and (p_id is null or i.id=p_id)
 order by i.last_at desc limit 100
$$;
create or replace function public.ikey_terminal_incidents_update(p_items jsonb) returns integer
language plpgsql security invoker set search_path='' as $$
declare item jsonb; n integer:=0;
begin
 if jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items) not between 1 and 30 then raise exception 'INVALID_BATCH'; end if;
 for item in select value from jsonb_array_elements(p_items) loop
  if coalesce(item->>'id','') !~ '^[a-f0-9]{32}$' or coalesce(item->>'state','') not in ('open','acknowledged','in_progress','resolved') or coalesce(item->>'version','') !~ '^[0-9]{1,16}$' then raise exception 'INVALID_ITEM'; end if;
  update public.ikey_terminal_incidents set state=item->>'state',version=version+1
  where id=item->>'id' and version=(item->>'version')::bigint and last_at>=now()-interval '30 days';
  if not found then raise exception 'STALE_INCIDENT' using errcode='40001'; end if;
  n:=n+1;
 end loop;
 return n;
end $$;
revoke all on function public.ikey_terminal_incidents_list(text) from public,anon,authenticated;
revoke all on function public.ikey_terminal_incidents_update(jsonb) from public,anon,authenticated;
grant execute on function public.ikey_terminal_incidents_list(text),public.ikey_terminal_incidents_update(jsonb) to service_role;
create or replace function public.ikey_terminal_prune() returns integer
language sql security invoker set search_path='' as $$
 with old as (select id from public.ikey_terminal_events where occurred_at < now()-interval '30 days' order by occurred_at limit 5000),
 removed as (delete from public.ikey_terminal_events t using old where t.id=old.id returning 1),
 old_incidents as (select id from public.ikey_terminal_incidents where last_at < now()-interval '30 days' order by last_at limit 5000),
 removed_incidents as (delete from public.ikey_terminal_incidents t using old_incidents where t.id=old_incidents.id returning 1)
 select count(*)::integer from removed
$$;
commit;

