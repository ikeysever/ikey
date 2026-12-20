begin;
set local role service_role;
do $$
declare g text:='C'||repeat('a',32); g2 text:='C'||repeat('b',32); u text:='U'||repeat('a',32); u2 text:='U'||repeat('b',32);
 a jsonb; b jsonb; batch jsonb; i uuid; j uuid; due timestamptz:=now()+interval '1 minute';
begin
 if has_function_privilege('anon','public.ikey_group_claim()','EXECUTE') or has_table_privilege('authenticated','public.ikey_group_reminders','SELECT') then raise exception 'public data exposed'; end if;
 a:=public.ikey_group_command(g,u,'ev1','add',null,due,0,'first'); i:=(a->>'id')::uuid;
 a:=public.ikey_group_command(g,u,'ev1','add',null,due,0,'duplicate');
 if a->>'status'<>'duplicate' then raise exception 'duplicate not rejected'; end if;
 a:=public.ikey_group_command(g,u2,'ev2','cancel',i,null,0,null);
 if a->>'status'<>'not_found' then raise exception 'creator isolation failed'; end if;
 a:=public.ikey_group_command(g2,u,'ev3','cancel',i,null,0,null);
 if a->>'status'<>'not_found' then raise exception 'group isolation failed'; end if;
 a:=public.ikey_group_command(g,u,'ev4','add',null,due,1,'second');j:=(a->>'id')::uuid;
 a:=public.ikey_group_command(g2,u,'ev5','list',null,null,0,null);
 if jsonb_array_length(a->'rows')<>0 then raise exception 'list isolation failed'; end if;
 update public.ikey_group_reminders set due_at=now()-interval '1 minute' where id in(i,j);
 batch:=public.ikey_group_claim();if batch->>'group_id'<>g or batch->>'message' not like '%first%' or batch->>'message' not like '%second%' then raise exception 'group aggregation failed';end if;
 if public.ikey_group_claim() is not null then raise exception 'duplicate claim'; end if;
 if not public.ikey_group_finish((batch->>'id')::uuid,1,'retry',503) then raise exception 'finish failed';end if;
 update public.ikey_group_batches set next_at=now()-interval '1 second' where id=(batch->>'id')::uuid;
 b:=public.ikey_group_claim();if b->>'id'<>batch->>'id' or (b->>'attempts')::int<>2 then raise exception 'retry id changed';end if;
 if public.ikey_group_finish((b->>'id')::uuid,1,'accepted',200) then raise exception 'stale lease accepted';end if;
 if not public.ikey_group_finish((b->>'id')::uuid,2,'accepted',409) then raise exception 'accepted failed';end if;
 if (select state from public.ikey_group_reminders where id=i)<>'sent' or not exists(select 1 from public.ikey_group_reminders where id=j and state='pending' and due_at>now()) then raise exception 'repeat advancement failed';end if;
end $$;
rollback;
