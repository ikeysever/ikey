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

set role service_role;
insert into public.ikey_terminal_events(id,occurred_at,trace_id,category,level,event) values
('11111111-1111-4111-8111-111111111111:3',now(),'11111111-1111-4111-8111-111111111111','API','ERROR','{"id":"11111111-1111-4111-8111-111111111111:3","kind":"api","route":"/api/health","status":503}'),
('11111111-1111-4111-8111-111111111111:4',now(),'11111111-1111-4111-8111-111111111111','API','ERROR','{"id":"11111111-1111-4111-8111-111111111111:4","kind":"api","route":"/api/health","status":503}');
do $$
declare r record;
begin
 select * into r from public.ikey_terminal_incidents;
 if r.occurrences<>2 or r.version<>2 then raise exception 'incident aggregation failed';end if;
 begin
  perform public.ikey_terminal_incidents_update(jsonb_build_array(jsonb_build_object('id',r.id,'version',r.version,'state','resolved'),jsonb_build_object('id','aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','version',1,'state','resolved')));
  raise exception 'expected transaction conflict';
 exception when serialization_failure then null;
 end;
 if (select state from public.ikey_terminal_incidents where id=r.id)<>'open' then raise exception 'transaction did not roll back';end if;
 if public.ikey_terminal_incidents_update(jsonb_build_array(jsonb_build_object('id',r.id,'version',r.version,'state','resolved')))<>1 then raise exception 'incident update failed';end if;
end $$;
reset role;
do $$ begin if has_function_privilege('anon','public.ikey_terminal_incidents_update(jsonb)','EXECUTE') then raise exception 'public incident update';end if;end $$;

