create table public.projects(project_id text primary key,created_by_user_id text,status text);
create table public.project_access(project_id text,user_id text,entry_type text,status text,role text);
create table public.device_test_commands(command_id uuid primary key,project_id text,action text,status text,execution_result text,completed_at timestamptz);
insert into public.projects values('p1','u1','active'),('p2','u2','active');
insert into public.project_access values('p1','u2','member','approved','member');
