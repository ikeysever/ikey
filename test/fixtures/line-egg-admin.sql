begin;
do $$
declare uid text:='U'||repeat('c',32); actor text:='admin-test'; v bigint; due timestamptz; t text; u record; id uuid:=gen_random_uuid(); req uuid:=gen_random_uuid();
begin
 if has_table_privilege('anon','public.ikey_egg_contacts','SELECT') or has_function_privilege('authenticated','public.ikey_egg_admin_users(integer)','EXECUTE') then raise exception 'privacy';end if;
 if not public.ikey_egg_contact(uid,'彩蛋',now(),false) then raise exception 'contact';end if;
 if not public.ikey_egg_draft(uid,'{"step":"time"}'::jsonb,now()+interval '10 minutes') then raise exception 'draft';end if;
 if (select draft->>'step' from public.ikey_egg_contacts where line_id=uid)<>'time' then raise exception 'draft missing';end if;
 select * into u from public.ikey_egg_admin_users(0) where line_id=uid;if u.last_message<>'彩蛋' or u.username is not null then raise exception 'unbound identity';end if;
 insert into public.gen3_users values(id,'test-account');insert into public.line_bindings values(id,uid,'bound');
 select * into u from public.ikey_egg_admin_users(0) where line_id=uid;if u.username<>'test-account' then raise exception 'bound identity';end if;
 due:=date_trunc('minute',now())+interval '10 minutes';t:=to_char(due at time zone 'Asia/Taipei','HH24:MI');
 if not public.ikey_egg_save(uid,'wake',t,array[]::smallint[],'one',due,gen_random_uuid()) then raise exception 'save';end if;
 select version into v from public.ikey_egg_reminders where line_id=uid and kind='wake';
 if not public.ikey_egg_admin_control(actor,uid,'wake',v,'pause',gen_random_uuid()) then raise exception 'pause';end if;
 select version into v from public.ikey_egg_reminders where line_id=uid and kind='wake';
 if not public.ikey_egg_admin_edit(actor,uid,'wake',v,t,array[]::smallint[],'math',due,gen_random_uuid()) then raise exception 'edit';end if;
 if (select enabled from public.ikey_egg_reminders where line_id=uid and kind='wake') then raise exception 'edit enabled paused row';end if;
 if public.ikey_egg_admin_edit(actor,uid,'wake',v,t,array[]::smallint[],'math',due,gen_random_uuid()) then raise exception 'stale write';end if;
 if not public.ikey_egg_admin_reserve(actor,uid,req,20) then raise exception 'reserve';end if;
 if public.ikey_egg_admin_reserve(actor,uid,gen_random_uuid(),20) then raise exception 'cooldown';end if;
 if not public.ikey_egg_admin_result(req,'accepted') then raise exception 'audit';end if;
 perform public.ikey_egg_contact(uid,null,now(),true);
 if public.ikey_egg_admin_reserve(actor,uid,gen_random_uuid(),20) then raise exception 'blocked';end if;
end $$;
rollback;