begin;
do $$
declare uid text:='U'||repeat('a',32); uid2 text:='U'||repeat('b',32); r public.ikey_egg_reminders%rowtype; rid uuid; first_delivery uuid; v bigint; n integer; at_time text; due timestamptz;
begin
 if has_table_privilege('anon','public.ikey_egg_reminders','SELECT') or has_function_privilege('authenticated','public.ikey_egg_control(text,text,text,bigint,uuid,integer,integer)','EXECUTE') then raise exception 'public privileges';end if;
 due:=date_trunc('minute',now())+interval '2 minutes';at_time:=to_char(due at time zone 'Asia/Taipei','HH24:MI');
 if not public.ikey_egg_save(uid,'wake',at_time,array[]::smallint[],'math',due,gen_random_uuid()) then raise exception 'save failed';end if;
 if not public.ikey_egg_save(uid,'sleep',at_time,array[]::smallint[],'one',due,gen_random_uuid()) then raise exception 'sleep save failed';end if;
 select count(*) into n from public.ikey_egg_reminders where line_id=uid;if n<>2 then raise exception 'two reminder limit';end if;
 update public.ikey_egg_reminders set due_at=now()-interval '1 second' where line_id=uid and kind='wake';
 select * into r from public.ikey_egg_claim(10,1); if r.attempt<>1 or r.delivery_id is null then raise exception 'first claim';end if;
 rid:=r.run_id;first_delivery:=r.delivery_id;v:=r.version;
 select count(*) into n from public.ikey_egg_claim(10,1);if n<>0 then raise exception 'lease duplicate';end if;
 if not public.ikey_egg_finish(uid,'wake',v,first_delivery,'retry') then raise exception 'retry';end if;
 update public.ikey_egg_reminders set lease_until=now()-interval '1 second' where line_id=uid and kind='wake';
 select * into r from public.ikey_egg_claim(10,1);if r.delivery_id<>first_delivery or r.attempt<>1 then raise exception 'retry identity';end if;
 if public.ikey_egg_control(uid2,'wake','stop',v,rid,null,null) then raise exception 'cross-user cancellation';end if;
 if not public.ikey_egg_finish(uid,'wake',v,first_delivery,'accepted') then raise exception 'accept';end if;
 if public.ikey_egg_control(uid,'wake','answer',v,rid,-1,1) then raise exception 'wrong answer accepted';end if;
 if not public.ikey_egg_control(uid,'wake','answer',v,rid,3+(r.joke_seed+1)%8+(r.joke_seed+3)%8,1) then raise exception 'valid answer rejected';end if;
 select * into r from public.ikey_egg_reminders where line_id=uid and kind='wake';if r.enabled or r.run_id is not null then raise exception 'single reminder not stopped';end if;
 if public.ikey_egg_control(uid,'wake','resume',v,null,null,null) then raise exception 'expired one-shot resumed';end if;
 if not public.ikey_egg_control(uid,'wake','delete',v,null,null,null) then raise exception 'delete';end if;
 if not public.ikey_egg_save(uid,'wake',at_time,array[]::smallint[],'one',due,gen_random_uuid()) then raise exception 'recreate';end if;
 if public.ikey_egg_control(uid,'wake','delete',v,null,null,null) then raise exception 'stale delete';end if;
 select count(*) into n from public.ikey_egg_delivery_budget;if n<>1 then raise exception 'retry double budget';end if;
end $$;
rollback;
