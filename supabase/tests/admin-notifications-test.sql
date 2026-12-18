-- Tests for 021_admin_notifications.sql: who may send, the fixed groups (blocked accounts and admins left out),
-- text rules (lengths, plain text, no links), the reason, the stale-preview check, the hourly limit, saving one
-- message per person, push in batches of 100, the audit row, the history, and riders reading and marking only their own.
-- Run on a fresh database with schema.sql and ALL migrations (see privacy-test.sql for the commands), then:
--   psql -d p -v ON_ERROR_STOP=1 -f supabase/tests/admin-notifications-test.sql
-- The last line is "ALL NOTIFICATIONS CHECKS PASSED" when everything holds.
\set ON_ERROR_STOP 1
\set QUIET 1
set client_min_messages = notice;
\o /dev/null

create function pg_temp.check(ok boolean, what text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'NOTIFICATIONS CHECK FAILED: %', what; end if;
  raise notice 'ok: %', what;
end $$;
create function pg_temp.fails(stmt text, msg text default null) returns boolean language plpgsql as $$
begin
  execute stmt;
  return false;
exception when others then
  if msg is not null and sqlerrm not like '%' || msg || '%' then
    raise notice 'unexpected error: %', sqlerrm;
    return false;
  end if;
  return true;
end $$;
create function pg_temp.as_user(uid text, aal text default 'aal2') returns void language plpgsql as $$
begin
  perform set_config('request.uid', uid, false);
  perform set_config('request.jwt.claims', json_build_object('aal', aal)::text, false);
end $$;

-- ---------- People ----------
-- A owner · O operations · Y safety · F finance · S support · B, D riders · K blocked rider
-- C approved driver (papers fine) · G approved driver (permit expires in 10 days) · P pending driver · X suspended driver
insert into auth.users values
 ('00000000-0000-0000-0000-00000000000a','a@x','{"full_name":"Ada Owner","phone":"+264810000001"}'),
 ('00000000-0000-0000-0000-000000000001','o@x','{"full_name":"Olga Ops","phone":"+264810000011"}'),
 ('00000000-0000-0000-0000-000000000002','y@x','{"full_name":"Yolanda Safety","phone":"+264810000012"}'),
 ('00000000-0000-0000-0000-00000000000f','f@x','{"full_name":"Fiina Finance","phone":"+264810000006"}'),
 ('00000000-0000-0000-0000-000000000005','s@x','{"full_name":"Saara Support","phone":"+264810000007"}'),
 ('00000000-0000-0000-0000-00000000000b','b@x','{"full_name":"Beata Rider","phone":"+264 81 234 5678"}'),
 ('00000000-0000-0000-0000-00000000000d','d@x','{"full_name":"Dina Nangolo","phone":"+264 81 876 5432"}'),
 ('00000000-0000-0000-0000-000000000008','k@x','{"full_name":"Kati Blocked","phone":"+264 81 234 0008"}'),
 ('00000000-0000-0000-0000-00000000000c','c@x','{"full_name":"Clara Driver","phone":"+264 81 000 0003","role":"driver"}'),
 ('00000000-0000-0000-0000-000000000006','g@x','{"full_name":"Gerda Kapia","phone":"+264 81 000 0016","role":"driver"}'),
 ('00000000-0000-0000-0000-000000000007','p@x','{"full_name":"Petra Pending","phone":"+264 81 000 0017","role":"driver"}'),
 ('00000000-0000-0000-0000-000000000009','x@x','{"full_name":"Xenia Suspended","phone":"+264 81 000 0019","role":"driver"}');
update profiles set role = 'admin' where id in ('00000000-0000-0000-0000-00000000000a','00000000-0000-0000-0000-000000000001',
  '00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-00000000000f','00000000-0000-0000-0000-000000000005');
insert into admin_members (user_id, role) values
 ('00000000-0000-0000-0000-00000000000a','owner'), ('00000000-0000-0000-0000-000000000001','operations'),
 ('00000000-0000-0000-0000-000000000002','safety'), ('00000000-0000-0000-0000-00000000000f','finance'),
 ('00000000-0000-0000-0000-000000000005','support');
set session_replication_role = replica;
update profiles set blocked = true where id = '00000000-0000-0000-0000-000000000008';
insert into drivers (id, car_make, car_colour, plate, permit_number, permit_expiry, prdp_expiry, roadworthy_expiry,
                     insurance_expiry, police_clearance_date, id_number, licence_expiry, status, is_online)
select v.id::uuid, 'Toyota Corolla', 'White', v.plate, 'PPT-' || v.plate, v.permit::date, '2030-01-01', '2030-01-01', '2030-01-01',
       current_date, v.idn, '2030-01-01', v.st, false
from (values ('00000000-0000-0000-0000-00000000000c', 'N 1 W', '90010100121', 'approved', '2030-01-01'),
             ('00000000-0000-0000-0000-000000000006', 'N 2 W', '90010100122', 'approved', (current_date + 10)::text),
             ('00000000-0000-0000-0000-000000000007', 'N 3 W', '90010100123', 'pending', '2030-01-01'),
             ('00000000-0000-0000-0000-000000000009', 'N 4 W', '90010100124', 'suspended', (current_date - 5)::text)) as v(id, plate, idn, st, permit);
set session_replication_role = origin;
-- Phones with notifications on: Beata (two phones), Clara, and the owner.
insert into push_tokens (token, user_id) values ('ExponentPushToken[b1]', '00000000-0000-0000-0000-00000000000b'),
  ('ExponentPushToken[b2]', '00000000-0000-0000-0000-00000000000b'), ('ExponentPushToken[c1]', '00000000-0000-0000-0000-00000000000c'),
  ('ExponentPushToken[a1]', '00000000-0000-0000-0000-00000000000a');
delete from net.sent;

set role authenticated;
-- ---------- Who may send ----------
do $$ declare u text; begin
  foreach u in array array['00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-00000000000f','00000000-0000-0000-0000-000000000005'] loop
    perform pg_temp.as_user(u);
    perform pg_temp.check(pg_temp.fails($q$select admin_notify_preview('riders')$q$, 'cannot send'), 'cannot preview: ' || u);
    perform pg_temp.check(pg_temp.fails($q$select admin_notify_send('riders', 'Hello there', 'A message for riders today', 'Testing the send rules', 2)$q$, 'cannot send'), 'cannot send: ' || u);
    perform pg_temp.check(pg_temp.fails($q$select admin_notify_history()$q$, 'cannot send'), 'cannot read history: ' || u);
  end loop;
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-000000000001', 'aal1');
select pg_temp.check(pg_temp.fails($$select admin_notify_preview('riders')$$, 'cannot send'), 'operations without MFA refused');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.check(pg_temp.fails($$select admin_notify_send('riders', 'Hello there', 'A message for riders today', 'Testing the send rules', 2)$$),
  'a rider cannot send');
select pg_temp.check(pg_temp.fails($$select push(array['00000000-0000-0000-0000-00000000000d'::uuid], 'x', 'y')$$), 'a rider cannot call push()');
select pg_temp.check(pg_temp.fails($$select notify_audience('riders')$$), 'a rider cannot list a group');

-- ---------- Groups ----------
select pg_temp.as_user('00000000-0000-0000-0000-000000000001');
select pg_temp.check((select (j->>'people')::int = 2 and (j->>'phones')::int = 1 from admin_notify_preview('riders') j),
  'riders: 2 (blocked Kati and admins left out), 1 with notifications on');
select pg_temp.check((select (j->>'people')::int = 4 and (j->>'phones')::int = 1 from admin_notify_preview('drivers') j), 'all drivers: 4');
select pg_temp.check((select (admin_notify_preview('drivers_approved')->>'people')::int = 2), 'approved drivers: 2');
select pg_temp.check((select (admin_notify_preview('drivers_pending')->>'people')::int = 1), 'pending drivers: 1');
select pg_temp.check((select (admin_notify_preview('drivers_expiring')->>'people')::int = 1), 'expiring: Gerda only (suspended Xenia left out)');
select pg_temp.check(pg_temp.fails($$select admin_notify_preview('everyone_ever')$$, 'Unknown group'), 'unknown group refused');

-- ---------- Text rules ----------
select pg_temp.check(pg_temp.fails($$select admin_notify_send('riders', 'Hi', 'A message for riders today', 'Testing the send rules', 2)$$, 'title of at least'), 'short title refused');
select pg_temp.check(pg_temp.fails($$select admin_notify_send('riders', repeat('t', 61), 'A message for riders today', 'Testing the send rules', 2)$$, 'title under 60'), 'long title refused');
select pg_temp.check(pg_temp.fails($$select admin_notify_send('riders', 'Hello there', repeat('m', 241), 'Testing the send rules', 2)$$, 'under 240'), 'long message refused');
select pg_temp.check(pg_temp.fails($$select admin_notify_send('riders', 'Hello there', 'Claim your prize at https://evil.example', 'Testing the send rules', 2)$$, 'links are not allowed'), 'https link refused');
select pg_temp.check(pg_temp.fails($$select admin_notify_send('riders', 'Hello there', 'Claim your prize at www.evil.example now', 'Testing the send rules', 2)$$, 'links'), 'www link refused');
select pg_temp.check(pg_temp.fails($$select admin_notify_send('riders', 'Hello there', 'Claim your prize at uber4her-free.com today', 'Testing the send rules', 2)$$, 'links'), 'bare domain refused');
select pg_temp.check(pg_temp.fails($$select admin_notify_send('riders', 'Hello'||chr(7)||'there', 'A message for riders today', 'Testing the send rules', 2)$$, 'plain text'), 'control characters refused');
select pg_temp.check(pg_temp.fails($$select admin_notify_send('riders', 'Hello there', 'A message for riders today', 'short', 2)$$, 'reason of at least'), 'short reason refused');
select pg_temp.check(pg_temp.fails($$select admin_notify_send('riders', 'Hello there', 'A message for riders today', 'Testing the send rules', 3)$$, 'group changed'), 'stale preview refused');
select pg_temp.check((select count(*) from net.sent) = 0, 'nothing was pushed by refused sends');

-- ---------- Send ----------
select pg_temp.check((select (j->>'people')::int = 2 and (j->>'phones')::int = 1
  from admin_notify_send('riders', 'Holiday hours', E'Our team answers SOS 24/7 over the holidays.\nStay safe, N$15.00 minimum fare stays.', 'Letting riders know about the holidays', 2) j),
  'sent to 2 riders, 1 phone (newline and N$15.00 are fine)');
reset role;
select pg_temp.check((select count(*) from user_messages) = 2, 'one message saved per rider');
select pg_temp.check((select count(*) from net.sent) = 1 and (select jsonb_array_length(body) from net.sent) = 2, 'one push request with Beata''s two phones');
select pg_temp.check((select body->0->'data'->>'screen' from net.sent) = 'messages', 'the push opens the Messages card');
select pg_temp.check((select count(*) = 1 from admin_audit_log where action = 'notify.send' and admin_role = 'operations'
  and reason = 'Letting riders know about the holidays' and changes->>'group' = 'riders' and (changes->>'people')::int = 2), 'the send is in the audit log');
select pg_temp.check(pg_temp.fails($$update admin_broadcasts set title = 'changed'$$, 'cannot be changed'), 'sent messages cannot be edited, even in the SQL editor');
select pg_temp.check(pg_temp.fails($$delete from admin_broadcasts$$, 'cannot be changed'), 'sent messages cannot be deleted');

-- Batches of 100: 250 phones for Dina go out as 3 requests.
delete from net.sent;
insert into push_tokens (token, user_id) select 'ExponentPushToken[d' || g || ']', '00000000-0000-0000-0000-00000000000d' from generate_series(1, 250) g;
select push(array['00000000-0000-0000-0000-00000000000d'::uuid], 'Batch test', 'Batch test body');
select pg_temp.check((select array_agg(jsonb_array_length(body) order by id) from net.sent) = array[100, 100, 50], 'push splits 250 phones into 100 + 100 + 50');
delete from push_tokens where user_id = '00000000-0000-0000-0000-00000000000d';

-- ---------- Riders read their own ----------
set role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
select pg_temp.check((select jsonb_array_length(my_messages()) = 1 and my_messages()->0->>'title' = 'Holiday hours'
  and my_messages()->0->>'read_at' is null), 'Beata sees her message, unread');
select pg_temp.check((select count(*) from user_messages) = 1, 'Beata reads only her own message rows');
select pg_temp.check(pg_temp.fails($$select count(*) from admin_broadcasts$$), 'admin_broadcasts is closed to the app');
select pg_temp.check(pg_temp.fails($$update user_messages set read_at = now()$$), 'no direct edits of messages');
select pg_temp.check(pg_temp.fails($$delete from user_messages$$), 'no deleting messages');
select pg_temp.check(pg_temp.fails($$insert into user_messages (user_id, broadcast_id) select user_id, broadcast_id from user_messages$$), 'no inserting messages');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000d');
select pg_temp.check((select mark_messages_read(array(select (x->>'id')::uuid from jsonb_array_elements(my_messages()) x))) = 1, 'Dina marks hers read');
create temp table beata_msg as select id from user_messages where false;
reset role;
insert into beata_msg select id from user_messages where user_id = '00000000-0000-0000-0000-00000000000b';
grant select on beata_msg to authenticated;
set role authenticated;
select pg_temp.check((select mark_messages_read(array(select id from beata_msg))) = 0, 'Dina cannot mark Beata''s message read');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c');
select pg_temp.check(jsonb_array_length(my_messages()) = 0, 'a driver got no rider message');

-- ---------- History ----------
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.check((select (j->>'total')::int = 1 and j->'rows'->0->>'sent_by_name' = 'Olga Ops' and (j->'rows'->0->>'read')::int = 1
  and (j->'rows'->0->>'people')::int = 2 from admin_notify_history() j), 'owner sees the history with the read count');
select pg_temp.check(pg_temp.fails($$select count(*) from admin_broadcasts$$), 'even the owner reads broadcasts only through the functions');

-- ---------- Hourly limit ----------
select pg_temp.as_user('00000000-0000-0000-0000-000000000001');
select admin_notify_send('drivers_pending', 'Next step ' || g, 'Bring your papers to the office this week.', 'Reminder for applicants', 1) from generate_series(2, 5) g;
select pg_temp.check((select (admin_notify_preview('riders')->>'sent_last_hour')::int = 5), 'preview shows 5 sent in the last hour');
select pg_temp.check(pg_temp.fails($$select admin_notify_send('drivers_pending', 'Sixth one', 'Bring your papers to the office this week.', 'Reminder for applicants', 1)$$, '5 messages an hour'),
  'the 6th send in an hour is refused');
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
select pg_temp.check((select (admin_notify_send('drivers_pending', 'From the owner', 'Bring your papers to the office this week.', 'Owner reminder for applicants', 1)->>'people')::int = 1),
  'the limit is per admin');
select pg_temp.as_user('00000000-0000-0000-0000-000000000007');
select pg_temp.check(jsonb_array_length(my_messages()) = 5, 'Petra got all 5 messages');

reset role;
\o
select 'ALL NOTIFICATIONS CHECKS PASSED' as result;
