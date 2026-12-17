create table public.gen3_users(user_id uuid primary key, username text);
create table public.line_bindings(user_id uuid, line_user_id text, status text);
