-- ============================================================================================
-- Task A11: the admin Notifications page and the in-app Messages card.
-- Run AFTER 020_admin_users.sql.
--
-- * admin_broadcasts   one row per message an admin sent (append-only, read only through the functions).
-- * user_messages      one row per person per message. A person reads only her own and can only mark them read.
-- * admin_notify_preview(group)  how many people are in a group and how many have phone notifications on.
-- * admin_notify_send(group, title, message, reason, expected_people)  saves the message for everyone in the group
--   and sends phone notifications. Refused if the group changed size since the preview.
-- * admin_notify_history(page)   what was sent, by whom, and how many have read it.
-- * my_messages() / mark_messages_read(ids)  for the Messages card in the app.
-- * push() now sends in batches of 100 (Expo's limit for one request).
-- Groups are fixed and built by the database: admins cannot pick people or type phone numbers.
-- Blocked accounts and admins are never in a group. Plain text only, no web links, 5 sends per admin per hour.
-- Undo: supabase/rollback/021_admin_notifications_down.sql
-- ============================================================================================

-- ---------- Tables ----------
create table if not exists public.admin_broadcasts (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  sent_by uuid references public.profiles on delete set null,
  sent_by_role text,
  audience text not null,
  title text not null,
  body text not null,
  reason text not null,
  people int not null,
  phones int not null
);
create index if not exists admin_broadcasts_sent_idx on public.admin_broadcasts (sent_by, created_at desc);
alter table public.admin_broadcasts enable row level security; -- no policies: functions only

create table if not exists public.user_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles on delete cascade,
  broadcast_id uuid not null references public.admin_broadcasts on delete cascade,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  unique (user_id, broadcast_id)
);
create index if not exists user_messages_user_idx on public.user_messages (user_id, created_at desc);
alter table public.user_messages enable row level security;
drop policy if exists "read own messages" on public.user_messages;
create policy "read own messages" on public.user_messages for select using (user_id = auth.uid());

-- Append-only: nobody (not even the SQL editor by accident) edits or deletes a sent message.
create or replace function public.admin_broadcasts_append_only() returns trigger
language plpgsql set search_path = public as $$
begin
  raise exception 'Sent messages cannot be changed or deleted';
end $$;
drop trigger if exists admin_broadcasts_no_change on public.admin_broadcasts;
create trigger admin_broadcasts_no_change before update or delete on public.admin_broadcasts
  for each row execute function public.admin_broadcasts_append_only();

do $$ begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on public.admin_broadcasts from authenticated';
    execute 'revoke all on public.user_messages from authenticated';
    execute 'grant select on public.user_messages to authenticated';
  end if;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on public.admin_broadcasts from anon';
    execute 'revoke all on public.user_messages from anon';
  end if;
end $$;

-- ---------- Push in batches ----------
-- Same as before, but Expo accepts at most 100 messages per request, so larger groups are split.
create or replace function public.push(users uuid[], title text, body text, data jsonb default '{}') returns void
language plpgsql security definer set search_path = public as $$
declare msgs jsonb;
begin
  for msgs in
    select jsonb_agg(m) from (
      select jsonb_build_object('to', t.token, 'title', title, 'body', body, 'data', data, 'sound', 'default', 'channelId', 'rides') as m,
             (row_number() over (order by t.token) - 1) / 100 as batch
      from push_tokens t where t.user_id = any(users)
    ) x group by batch order by batch
  loop
    perform net.http_post(
      url := 'https://exp.host/--/api/v2/push/send',
      body := msgs,
      headers := '{"Content-Type": "application/json", "Accept": "application/json"}'::jsonb
    );
  end loop;
exception when others then
  raise warning 'push failed: %', sqlerrm;
end $$;

-- ---------- Groups (internal) ----------
create or replace function public.notify_audience(p_group text) returns setof uuid
language plpgsql stable security definer set search_path = public as $$
begin
  if p_group = 'riders' then
    return query select p.id from profiles p where p.role = 'rider' and not p.blocked;
  elsif p_group in ('drivers', 'drivers_approved', 'drivers_pending', 'drivers_expiring') then
    return query
      select d.id from drivers d join profiles p on p.id = d.id
      where p.role = 'driver' and not p.blocked
        and case p_group
              when 'drivers' then true
              when 'drivers_approved' then d.status = 'approved'
              when 'drivers_pending' then d.status = 'pending'
              else d.status <> 'suspended' and (
                     d.licence_expiry is null or d.licence_expiry < current_date + 30
                  or d.permit_expiry < current_date + 30 or d.prdp_expiry < current_date + 30
                  or d.roadworthy_expiry < current_date + 30 or d.insurance_expiry < current_date + 30
                  or d.police_clearance_date < current_date + 30 - interval '6 months')
            end;
  else
    raise exception 'Unknown group';
  end if;
end $$;

create or replace function public.notify_text_problem(p_title text, p_body text) returns text
language plpgsql immutable set search_path = public as $$
declare t text := trim(coalesce(p_title, '')); b text := trim(coalesce(p_body, ''));
begin
  if length(t) < 3 then return 'Write a title of at least 3 characters'; end if;
  if length(t) > 60 then return 'Keep the title under 60 characters'; end if;
  if length(b) < 10 then return 'Write a message of at least 10 characters'; end if;
  if length(b) > 240 then return 'Keep the message under 240 characters'; end if;
  if t ~ '[[:cntrl:]]' or b ~ '[\x01-\x09\x0b-\x1f\x7f]' then return 'Use plain text only'; end if;
  if (t || ' ' || b) ~* '(https?://|www\.|\m[a-z0-9-]+\.(com|net|org|na|co|io|me|ly|app|link|info|biz|xyz|za|page|site|online|gl|gd|to)\M)' then
    return 'Web links are not allowed in messages';
  end if;
  return null;
end $$;

-- ---------- Preview ----------
create or replace function public.admin_notify_preview(p_group text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare n int; ph int;
begin
  if not admin_can('notifications.send') then raise exception 'Your role cannot send notifications' using errcode = '42501'; end if;
  select count(*), count(*) filter (where exists (select 1 from push_tokens t where t.user_id = a.id))
    into n, ph from notify_audience(p_group) a(id);
  return jsonb_build_object('group', p_group, 'people', n, 'phones', ph,
    'sent_last_hour', (select count(*) from admin_broadcasts where sent_by = auth.uid() and created_at > now() - interval '1 hour'));
end $$;

-- ---------- Send ----------
create or replace function public.admin_notify_send(p_group text, p_title text, p_body text, p_reason text, p_expected_people int)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  why text := trim(coalesce(p_reason, ''));
  t text := trim(coalesce(p_title, ''));
  b text := trim(coalesce(p_body, ''));
  problem text;
  ids uuid[];
  ph int;
  bid uuid;
begin
  if not admin_can('notifications.send') then raise exception 'Your role cannot send notifications' using errcode = '42501'; end if;
  if length(why) < 10 then raise exception 'Write a reason of at least 10 characters'; end if;
  if length(why) > 300 then raise exception 'Keep the reason under 300 characters'; end if;
  problem := notify_text_problem(t, b);
  if problem is not null then raise exception '%', problem; end if;
  -- One send at a time per admin, so the hourly limit cannot be passed by clicking twice.
  perform pg_advisory_xact_lock(hashtext('admin_notify_send:' || auth.uid()::text));
  if (select count(*) from admin_broadcasts where sent_by = auth.uid() and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'You can send 5 messages an hour. Try again later.';
  end if;
  select coalesce(array_agg(id), '{}') into ids from notify_audience(p_group) a(id);
  if p_expected_people is distinct from cardinality(ids) then
    raise exception 'The group changed since you checked it (now % people). Check it again before sending.', cardinality(ids);
  end if;
  if cardinality(ids) = 0 then raise exception 'Nobody is in this group'; end if;
  select count(distinct user_id) into ph from push_tokens where user_id = any(ids);

  insert into admin_broadcasts (sent_by, sent_by_role, audience, title, body, reason, people, phones)
  values (auth.uid(), admin_role(), p_group, t, b, why, cardinality(ids), ph) returning id into bid;
  insert into user_messages (user_id, broadcast_id) select unnest(ids), bid;
  perform push(ids, t, b, jsonb_build_object('screen', 'messages', 'message', bid));

  perform set_config('app.admin_reason', why, true);
  perform write_admin_audit('notify.send', 'broadcast', bid::text,
    jsonb_build_object('group', p_group, 'people', cardinality(ids), 'phones', ph, 'title', t));
  return jsonb_build_object('id', bid, 'people', cardinality(ids), 'phones', ph);
end $$;

-- ---------- History ----------
create or replace function public.admin_notify_history(p_page int default 1) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare per int := 20; pg int := greatest(coalesce(p_page, 1), 1); total int; out_rows jsonb;
begin
  if not admin_can('notifications.send') then raise exception 'Your role cannot send notifications' using errcode = '42501'; end if;
  select count(*) into total from admin_broadcasts;
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', b.id, 'created_at', b.created_at, 'sent_by_name', p.full_name, 'sent_by_role', b.sent_by_role,
      'audience', b.audience, 'title', b.title, 'body', b.body, 'reason', b.reason, 'people', b.people, 'phones', b.phones,
      'read', (select count(*) from user_messages m where m.broadcast_id = b.id and m.read_at is not null))
      order by b.created_at desc), '[]')
  into out_rows
  from (select * from admin_broadcasts order by created_at desc offset (pg - 1) * per limit per) b
  left join profiles p on p.id = b.sent_by;
  return jsonb_build_object('rows', out_rows, 'total', total, 'page', pg, 'per_page', per);
end $$;

-- ---------- For riders and drivers ----------
-- The signed-in person's messages, newest first (the last 20).
create or replace function public.my_messages() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by x->>'created_at' desc), '[]') from (
    select jsonb_build_object('id', m.id, 'created_at', b.created_at, 'title', b.title, 'body', b.body, 'read_at', m.read_at) as x
    from user_messages m join admin_broadcasts b on b.id = m.broadcast_id
    where m.user_id = auth.uid()
    order by b.created_at desc limit 20) s;
$$;

create or replace function public.mark_messages_read(ids uuid[]) returns int
language sql security definer set search_path = public as $$
  with u as (update user_messages set read_at = now()
             where user_id = auth.uid() and id = any(ids) and read_at is null returning 1)
  select count(*)::int from u;
$$;

-- ---------- Who may call what ----------
do $$ declare f text; r text; begin
  foreach f in array array['public.notify_audience(text)', 'public.notify_text_problem(text, text)',
                           'public.admin_broadcasts_append_only()'] loop
    foreach r in array array['public', 'anon', 'authenticated'] loop
      if r = 'public' or exists (select 1 from pg_roles where rolname = r) then
        execute format('revoke execute on function %s from %s', f, r);
      end if;
    end loop;
  end loop;
  foreach f in array array['public.admin_notify_preview(text)', 'public.admin_notify_send(text, text, text, text, int)',
                           'public.admin_notify_history(int)', 'public.my_messages()', 'public.mark_messages_read(uuid[])'] loop
    foreach r in array array['public', 'anon'] loop
      if r = 'public' or exists (select 1 from pg_roles where rolname = r) then
        execute format('revoke execute on function %s from %s', f, r);
      end if;
    end loop;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then
      execute format('grant execute on function %s to authenticated', f);
    end if;
  end loop;
  -- push() stays internal, as before.
  foreach r in array array['public', 'anon', 'authenticated'] loop
    if r = 'public' or exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke execute on function public.push(uuid[], text, text, jsonb) from %s', r);
    end if;
  end loop;
end $$;
