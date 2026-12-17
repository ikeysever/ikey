-- Opt-in terminal history; apply only after isolated validation and release review.
begin;
create table if not exists public.ikey_terminal_events (
 id text primary key check (id ~ '^[a-f0-9-]{36}:[0-9]{1,16}$'),
 occurred_at timestamptz not null,
 trace_id uuid not null,
 category text not null check (category in ('API','AUTH','UNLOCK','DEVICE','PUSH','LIFE','DB')),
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
commit;
