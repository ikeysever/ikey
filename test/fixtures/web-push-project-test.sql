do $$
declare d uuid; e uuid; c record; k text; result jsonb; cmd uuid:=gen_random_uuid(); real_cmd uuid:=gen_random_uuid(); revoked_cmd uuid:=gen_random_uuid();
begin
 if public.ikey_wp_project_subscribe('u2','p1',true,true) then raise exception 'member subscribed';end if;
 if public.ikey_wp_project_pref('u2','p1') is not null then raise exception 'member read settings';end if;
 if not public.ikey_wp_project_subscribe('u1','p1',true,true) then raise exception 'owner denied';end if;
 insert into public.project_access values('p1','u2','member','approved','admin');
 if not public.ikey_wp_project_subscribe('u2','p1',false,true) then raise exception 'admin denied';end if;
 d:=(public.ikey_wp_subscribe('u1','s2','https://fcm.googleapis.com/fresh',repeat('a',87),repeat('b',22),'new')->>'id')::uuid;
 e:=public.ikey_wp_test('u1','s2',d);select test_code into k from public.ikey_wp_events where id=e;
 if k is null then raise exception 'first verification missing';end if;
 select * into c from public.ikey_wp_claim() where event_id=e;
 perform public.ikey_wp_finish(e,d,c.claim_id,'accepted','mock');
 if not public.ikey_wp_verify('u1','s2',d,e,k) then raise exception 'verify failed';end if;
 update public.ikey_wp_events set created_at=now()-interval '2 minutes' where id=e;
 e:=public.ikey_wp_test('u1','s2',d);
 if e is null or (select test_code from public.ikey_wp_events where id=e) is not null then raise exception 'ordinary test asked for code';end if;
 select * into c from public.ikey_wp_claim() where event_id=e;
 perform public.ikey_wp_finish(e,d,c.claim_id,'accepted','mock');
 if public.ikey_wp_verify('u1','s2',d,e,'123456') then raise exception 'ordinary test accepted verification';end if;
 insert into public.auth_sessions values ('s4','u1',(now()+interval '1 day')::text,null);
 result:=public.ikey_wp_subscribe('u1','s4','https://fcm.googleapis.com/fresh',repeat('a',87),repeat('b',22),'new');
 if (result->>'verified')::boolean is distinct from true then raise exception 'same device re-login lost verification';end if;
 if public.ikey_wp_test('u1','s2',d) is not null then raise exception 'old session can test';end if;
 insert into public.device_test_commands values
 (cmd,'p1','SERIAL_TEST_UNLOCK','completed',null,now()),
 (real_cmd,'p1','PHYSICAL_UNLOCK','completed','UNLOCK_VERIFIED',now()),
 (gen_random_uuid(),'p1','PHYSICAL_UNLOCK','completed','UNLOCK_UNVERIFIED',now()),
 (gen_random_uuid(),'p1','PHYSICAL_UNLOCK','expired',null,now()),
 (gen_random_uuid(),'p1','SERIAL_TEST_UNLOCK','completed',null,now()-interval '1 hour');
 if public.ikey_wp_prepare_unlock()<>3 then raise exception 'unexpected event count';end if;
 if public.ikey_wp_prepare_unlock()<>0 then raise exception 'duplicate unlock events';end if;
 if not exists(select 1 from public.ikey_wp_events where run_id=cmd and user_id='u2' and unlock_type='serial') then raise exception 'admin serial missing';end if;
 if exists(select 1 from public.ikey_wp_events where run_id=real_cmd and user_id='u2') then raise exception 'unsubscribed physical event';end if;
 if not exists(select 1 from public.ikey_wp_events where run_id=real_cmd and user_id='u1' and unlock_type='physical') then raise exception 'owner physical missing';end if;
 delete from public.project_access where user_id='u2' and role='admin';
 if public.ikey_wp_unlock_allowed('u2','p1','serial') then raise exception 'revoked role still allowed';end if;
 insert into public.device_test_commands values(revoked_cmd,'p1','SERIAL_TEST_UNLOCK','completed',null,now());
 if public.ikey_wp_prepare_unlock()<>1 then raise exception 'role revocation ignored';end if;
 if has_table_privilege('anon','public.ikey_wp_project_subscriptions','select') then raise exception 'public data';end if;
end $$;
