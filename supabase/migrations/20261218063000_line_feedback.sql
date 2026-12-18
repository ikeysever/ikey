alter table public.ikey_wp_events drop constraint ikey_wp_events_kind_check;
alter table public.ikey_wp_events add constraint ikey_wp_events_kind_check
  check (kind in ('wake','sleep','test','unlock','feedback'));

create table public.ikey_wp_feedback (
  id uuid primary key,
  reporter text not null,
  body text not null check (char_length(body) between 1 and 1000),
  status text not null default 'pending' check (status in ('pending','in_progress','handled','closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.ikey_wp_feedback enable row level security;
revoke all on public.ikey_wp_feedback from public, anon, authenticated;
grant select, insert, update on public.ikey_wp_feedback to service_role;

create function public.ikey_wp_submit_feedback(p_id uuid, p_reporter text, p_body text, p_admins text[])
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  insert into public.ikey_wp_feedback(id, reporter, body) values (p_id,p_reporter,p_body)
    on conflict (id) do nothing;
  if not found then return false; end if;

  insert into public.ikey_wp_events(user_id,kind,run_id,title,body,expires_at)
    select distinct uid,'feedback',p_id,'收到 LINE 問題回報','請登入 iKey 通知中心查看回報。',now()+interval '1 hour'
    from unnest(p_admins) as uid;

  insert into public.ikey_wp_deliveries(event_id,device_id,session_id)
    select e.id,d.id,d.session_id
    from public.ikey_wp_events e
    join public.ikey_wp_devices d on d.user_id=e.user_id
    where e.kind='feedback' and e.run_id=p_id
      and d.revoked_at is null and d.verified_at is not null
      and public.ikey_wp_session(d.user_id,d.session_id)
      and exists (select 1 from public.ikey_wp_settings where singleton and enabled);
  return true;
end;
$$;
revoke all on function public.ikey_wp_submit_feedback(uuid,text,text,text[]) from public, anon, authenticated;
grant execute on function public.ikey_wp_submit_feedback(uuid,text,text,text[]) to service_role;
