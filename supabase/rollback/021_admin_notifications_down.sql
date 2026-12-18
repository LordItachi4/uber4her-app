-- Undo 021_admin_notifications.sql. Sent messages and their history are deleted with the tables.
drop function if exists public.admin_notify_preview(text);
drop function if exists public.admin_notify_send(text, text, text, text, int);
drop function if exists public.admin_notify_history(int);
drop function if exists public.my_messages();
drop function if exists public.mark_messages_read(uuid[]);
drop function if exists public.notify_audience(text);
drop function if exists public.notify_text_problem(text, text);
drop table if exists public.user_messages;
drop table if exists public.admin_broadcasts;
drop function if exists public.admin_broadcasts_append_only();

-- push() back to one request for everyone (as in schema.sql).
create or replace function public.push(users uuid[], title text, body text, data jsonb default '{}') returns void
language plpgsql security definer set search_path = public as $$
declare msgs jsonb;
begin
  select jsonb_agg(jsonb_build_object('to', t.token, 'title', title, 'body', body, 'data', data, 'sound', 'default', 'channelId', 'rides'))
    into msgs from push_tokens t where t.user_id = any(users);
  if msgs is null then return; end if;
  perform net.http_post(
    url := 'https://exp.host/--/api/v2/push/send',
    body := msgs,
    headers := '{"Content-Type": "application/json", "Accept": "application/json"}'::jsonb
  );
exception when others then
  raise warning 'push failed: %', sqlerrm;
end $$;
