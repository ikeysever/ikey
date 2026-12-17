-- Local CI-only substitute for hosted Supabase Vault; never deploy this fixture.
create role anon;
create role authenticated;
create role service_role;
create schema vault;
create table vault.secrets(id uuid default gen_random_uuid() primary key,name text,secret text,description text);
create view vault.decrypted_secrets as select id,name,secret as decrypted_secret from vault.secrets;
create function vault.create_secret(new_secret text,new_name text,new_description text) returns uuid language sql as $$insert into vault.secrets(name,secret,description) values(new_name,new_secret,new_description) returning id$$;
create function vault.update_secret(secret_id uuid,new_secret text) returns void language sql as $$update vault.secrets set secret=new_secret where id=secret_id$$;
