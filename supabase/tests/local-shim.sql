create schema auth;
create table auth.users (id uuid primary key, email text, raw_user_meta_data jsonb);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.uid', true), '')::uuid $$;
create role authenticated;
grant usage on schema public, auth to authenticated;
create publication supabase_realtime;
-- Fake pg_net: records pushes instead of sending them.
create schema net;
create table net.sent (id serial, url text, body jsonb);
create function net.http_post(url text, body jsonb, params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 1000)
returns bigint language sql as $$ insert into net.sent (url, body) values (url, body) returning id::bigint $$;
grant usage on schema net to authenticated;
grant all on all tables in schema net to authenticated;
grant all on all sequences in schema net to authenticated;
-- auth.jwt(): the signed-in user's token claims. Tests set request.jwt.claims to '{"aal":"aal1"}' to act
-- as someone who signed in with a password only; when unset, it behaves like a session with MFA done (aal2).
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{"aal":"aal2"}')::jsonb $$;
