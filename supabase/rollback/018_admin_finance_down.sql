-- Undo 018_admin_finance.sql: drops the finance functions, puts back the admin read rules on ratings, fare_quotes,
-- fare_change_requests, negotiation_events and driver_reviews, and the 017 admin_mark_paid (no note).
drop function if exists public.admin_finance_summary(timestamptz, timestamptz);
drop function if exists public.admin_finance_trips(text, timestamptz, timestamptz, text, text, int);
drop function if exists public.admin_driver_statements(timestamptz, timestamptz, text, int);
drop function if exists public.admin_finance_export(timestamptz, timestamptz);
drop function if exists public.admin_finance_period(timestamptz, timestamptz);

drop policy if exists "see ratings I gave or got" on public.ratings;
create policy "see ratings I gave or got" on public.ratings for select using (rater_id = auth.uid() or ratee_id = auth.uid() or is_admin());
drop policy if exists "rider reads own quotes" on public.fare_quotes;
create policy "rider reads own quotes" on public.fare_quotes for select using (rider_id = auth.uid() or is_admin());
drop policy if exists "parties read fare changes" on public.fare_change_requests;
create policy "parties read fare changes" on public.fare_change_requests for select using (is_admin()
  or exists (select 1 from rides r where r.id = fare_change_requests.ride_id and (r.rider_id = auth.uid() or r.driver_id = auth.uid())));
drop policy if exists "parties read negotiation history" on public.negotiation_events;
create policy "parties and admins read negotiation history" on public.negotiation_events for select using (is_admin() or actor_id = auth.uid()
  or exists (select 1 from rides r where r.id = negotiation_events.ride_id and (r.rider_id = auth.uid() or r.driver_id = auth.uid())));
drop policy if exists "the driver reads her reviews" on public.driver_reviews;
create policy "admins and the driver read reviews" on public.driver_reviews for select using (is_admin() or driver_id = auth.uid());

drop function if exists public.admin_mark_paid(uuid, text);
create function public.admin_mark_paid(ride uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare rid uuid;
begin
  if not admin_can('finance.mark_paid') then raise exception 'Your role cannot do this' using errcode = '42501'; end if;
  update rides set paid = true, paid_at = now() where id = ride and status = 'completed' and not paid returning id into rid;
  if rid is null then raise exception 'Trip not found, not finished, or already marked paid'; end if;
  return jsonb_build_object('id', rid, 'paid', true);
end $$;
revoke execute on function public.admin_mark_paid(uuid) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke execute on function public.admin_mark_paid(uuid) from anon'; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then execute 'grant execute on function public.admin_mark_paid(uuid) to authenticated'; end if;
end $$;
