-- Executed only against disposable PostgreSQL.
do $$
begin
 if has_table_privilege('anon','public.ikey_terminal_events','SELECT') or has_table_privilege('authenticated','public.ikey_terminal_events','INSERT') then raise exception 'public table access'; end if;
 if has_function_privilege('anon','public.ikey_terminal_prune()','EXECUTE') or has_function_privilege('authenticated','public.ikey_terminal_search(timestamptz,timestamptz,timestamptz,text,text,text,text)','EXECUTE') then raise exception 'public RPC access'; end if;
 if not (select relrowsecurity from pg_class where oid='public.ikey_terminal_events'::regclass) then raise exception 'RLS missing'; end if;
end $$;
set role service_role;
insert into public.ikey_terminal_events(id,occurred_at,trace_id,category,level,event) values
('11111111-1111-4111-8111-111111111111:1',now()-interval '31 days','11111111-1111-4111-8111-111111111111','AUTH','INFO','{"id":"11111111-1111-4111-8111-111111111111:1","actor":"old_user"}'),
('11111111-1111-4111-8111-111111111111:2',now()-interval '1 hour','11111111-1111-4111-8111-111111111111','AUTH','INFO','{"id":"11111111-1111-4111-8111-111111111111:2","actor":"test_user"}');
do $$ begin
 if (select count(*) from public.ikey_terminal_search(now()-interval '90 days',now(),now(),'','','',''))<>1 then raise exception '30-day read boundary wrong'; end if;
 if (select count(*) from public.ikey_terminal_search(now()-interval '1 day',now(),now(),'','AUTH','INFO','test_user'))<>1 then raise exception 'search failed'; end if;
 if public.ikey_terminal_prune()<>1 then raise exception 'retention prune failed'; end if;
 if (select count(*) from public.ikey_terminal_events)<>1 then raise exception 'prune affected recent data'; end if;
end $$;
reset role;
