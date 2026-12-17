create role anon; create role authenticated; create role service_role bypassrls;
create table public.gen3_users(user_id text primary key,username text,account_status text,locked_until text);
create table public.auth_sessions(session_id text primary key,user_id text,expires_at text,revoked_at text);
create table public.line_bindings(user_id text,line_user_id text,status text);
create table public.ikey_egg_reminders(line_id text,kind text,local_time text,days smallint[],mode text,enabled boolean,due_at timestamptz);
insert into public.gen3_users values ('u1','one','active',null),('u2','two','active',null);
insert into public.auth_sessions values ('s1','u1',(now()+interval '2 days')::text,null),('s2','u1',(now()+interval '2 days')::text,null),('s3','u2',(now()+interval '2 days')::text,null),('bad','u1','not-a-date',null);
insert into public.line_bindings values ('u1','line1','bound');
insert into public.ikey_egg_reminders values ('line1','wake','07:30',array[0,1,2,3,4,5,6]::smallint[],'alarm',true,now()+interval '1 day'),('line1','sleep','23:00',array[1,2,3,4,5]::smallint[],'one',true,now()+interval '1 day'),('unbound','wake','06:00',array[1]::smallint[],'one',true,now()+interval '1 day');
