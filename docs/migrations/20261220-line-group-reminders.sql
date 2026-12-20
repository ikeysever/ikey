begin;
create table public.ikey_group_reminders (
 id uuid primary key default gen_random_uuid(), group_id text not null check(group_id ~ '^C[0-9a-fA-F]{32}$'),
 creator text not null check(creator ~ '^U[0-9a-fA-F]{32}$'), due_at timestamptz not null,
 repeat_days integer not null check(repeat_days in (0,1,7)), body text not null check(char_length(body) between 1 and 180),
 state text not null default 'pending' check(state in ('pending','sending','sent','cancelled','failed')),
 batch_id uuid
);
create index ikey_group_due_idx on public.ikey_group_reminders(due_at) where state='pending';
create index ikey_group_scope_idx on public.ikey_group_reminders(group_id,state);
create table public.ikey_group_events(event_id text primary key, created_at timestamptz not null default now());
create table public.ikey_group_batches(
 id uuid primary key default gen_random_uuid(), group_id text not null, message text not null,
 attempts integer not null default 0, next_at timestamptz not null default now(), created_at timestamptz not null default now(),
 state text not null default 'retry' check(state in ('retry','sending','accepted','failed','quota')),
 http integer
);
alter table public.ikey_group_reminders enable row level security;
alter table public.ikey_group_events enable row level security;
alter table public.ikey_group_batches enable row level security;
revoke all on public.ikey_group_reminders,public.ikey_group_events,public.ikey_group_batches from public,anon,authenticated;
grant select,insert,update,delete on public.ikey_group_reminders,public.ikey_group_events,public.ikey_group_batches to service_role;

create function public.ikey_group_command(p_group text,p_user text,p_event text,p_action text,p_id uuid,p_due timestamptz,p_repeat integer,p_body text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare v_id uuid; v_rows jsonb;
begin
 if p_group !~ '^C[0-9a-fA-F]{32}$' or p_user !~ '^U[0-9a-fA-F]{32}$' or length(p_event) not between 1 and 128 then raise exception 'invalid source'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_group,418));
 insert into public.ikey_group_events(event_id) values(p_event) on conflict do nothing;
 if not found then return jsonb_build_object('status','duplicate'); end if;
 if p_action='list' then
  select coalesce(jsonb_agg(to_jsonb(t) order by t.due_at),'[]'::jsonb) into v_rows from
   (select id,due_at,repeat_days,body,state from public.ikey_group_reminders where group_id=p_group and state in ('pending','sending','failed') order by due_at limit 15)t;
  return jsonb_build_object('status','list','rows',v_rows);
 elsif p_action='cancel' then
  update public.ikey_group_reminders set state='cancelled' where group_id=p_group and creator=p_user and id=p_id and state in ('pending','failed') returning id into v_id;
  return jsonb_build_object('status',case when v_id is null then 'not_found' else 'cancelled' end);
 elsif p_action in ('add','edit') then
  if p_due<=now() or p_due>now()+interval '366 days' or p_repeat not in (0,1,7) or length(p_body) not between 1 and 180 then raise exception 'invalid schedule'; end if;
  if p_action='add' then
   if (select count(*) from public.ikey_group_reminders where group_id=p_group and state in ('pending','sending','failed'))>=15 then return jsonb_build_object('status','limit'); end if;
   insert into public.ikey_group_reminders(group_id,creator,due_at,repeat_days,body) values(p_group,p_user,p_due,p_repeat,p_body) returning id into v_id;
  else
   update public.ikey_group_reminders set due_at=p_due,repeat_days=p_repeat,body=p_body,state='pending',batch_id=null where group_id=p_group and creator=p_user and id=p_id and state in ('pending','failed') returning id into v_id;
  end if;
  return jsonb_build_object('status',case when v_id is null then 'not_found' else 'saved' end,'id',v_id);
 end if;
 raise exception 'invalid action';
end $$;
create function public.ikey_group_claim() returns jsonb language plpgsql security invoker set search_path='' as $$
declare b public.ikey_group_batches%rowtype; g text; v_message text;
begin
 perform pg_advisory_xact_lock(418,20261220);
 delete from public.ikey_group_events where created_at<now()-interval '30 days';
 update public.ikey_group_batches set state='failed' where state in ('retry','sending','quota') and next_at<=now() and (attempts>=3 or created_at<now()-interval '20 hours');
 update public.ikey_group_reminders r set state='failed' from public.ikey_group_batches x where r.batch_id=x.id and r.state='sending' and x.state='failed';
 if exists(select 1 from public.ikey_group_batches where http=429 and next_at>now()) then return null; end if;
 select * into b from public.ikey_group_batches where state in ('retry','sending','quota') and next_at<=now() and attempts<3 order by next_at limit 1 for update;
 if not found then
  select group_id into g from public.ikey_group_reminders where state='pending' and due_at<=now() order by due_at limit 1;
  if g is null then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended(g,418));
  select '⏰ iKey 群組提醒'||chr(10)||string_agg('• '||body,chr(10) order by due_at,id) into v_message
  from public.ikey_group_reminders where group_id=g and state='pending' and due_at<=now();
  if v_message is null then return null; end if;
  insert into public.ikey_group_batches(group_id,message) values(g,v_message) returning * into b;
  update public.ikey_group_reminders set state='sending',batch_id=b.id where group_id=g and state='pending' and due_at<=now();
 end if;
 update public.ikey_group_batches set state='sending',attempts=attempts+1,next_at=now()+interval '2 minutes' where id=b.id returning * into b;
 return to_jsonb(b);
end $$;
create function public.ikey_group_finish(p_id uuid,p_attempt integer,p_result text,p_http integer) returns boolean language plpgsql security invoker set search_path='' as $$
declare b public.ikey_group_batches%rowtype; final_state text;
begin
 if p_result not in ('retry','quota','failed','accepted') then raise exception 'invalid result'; end if;
 select * into b from public.ikey_group_batches where id=p_id and state='sending' and attempts=p_attempt for update;
 if not found then return false; end if;
 final_state:=case when p_result in ('retry','quota') and b.attempts>=3 then 'failed' else p_result end;
 update public.ikey_group_batches set state=final_state,http=p_http,next_at=now()+case when p_result='quota' then interval '1 hour' else interval '2 minutes' end where id=p_id;
 if final_state='accepted' then
  update public.ikey_group_reminders set state=case when repeat_days=0 then 'sent' else 'pending' end,
  due_at=case when repeat_days=0 then due_at else due_at+make_interval(days=>repeat_days*((floor(extract(epoch from (now()-due_at))/(repeat_days*86400)))::integer+1)) end,
  batch_id=null where batch_id=p_id and state='sending';
 elsif final_state='failed' then update public.ikey_group_reminders set state='failed' where batch_id=p_id and state='sending';
 end if;
 return true;
end $$;
revoke all on function public.ikey_group_command(text,text,text,text,uuid,timestamptz,integer,text),public.ikey_group_claim(),public.ikey_group_finish(uuid,integer,text,integer) from public,anon,authenticated;
grant execute on function public.ikey_group_command(text,text,text,text,uuid,timestamptz,integer,text),public.ikey_group_claim(),public.ikey_group_finish(uuid,integer,text,integer) to service_role;
commit;
