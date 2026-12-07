-- Ratings and payment tracking.
-- Run this AFTER schema.sql: SQL Editor > New query > paste > Run. Safe to run once.

-- ============ Columns ============
alter table public.profiles
  add column rating_avg numeric(3, 2),
  add column rating_count int not null default 0;

alter table public.rides
  add column paid boolean not null default false,
  add column paid_at timestamptz;

-- ============ Ratings ============
create table public.ratings (
  id uuid primary key default gen_random_uuid(),
  ride_id uuid not null references public.rides on delete cascade,
  rater_id uuid not null references public.profiles on delete cascade,
  ratee_id uuid not null references public.profiles on delete cascade,
  stars int not null check (stars between 1 and 5),
  comment text check (char_length(comment) <= 500),
  created_at timestamptz not null default now(),
  unique (ride_id, rater_id)
);
create index ratings_ratee_idx on public.ratings (ratee_id);

alter table public.ratings enable row level security;
create policy "see ratings I gave or got" on ratings for select
  using (rater_id = auth.uid() or ratee_id = auth.uid() or is_admin());
-- Ratings are written only through rate_ride().

-- Keep each person's average up to date.
create or replace function public.refresh_rating() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform set_config('app.rating_refresh', 'on', true);
  update profiles p set
    rating_avg = s.avg, rating_count = s.n
  from (select round(avg(stars)::numeric, 2) as avg, count(*)::int as n from ratings where ratee_id = new.ratee_id) s
  where p.id = new.ratee_id;
  perform set_config('app.rating_refresh', 'off', true);
  return new;
end $$;

create trigger ratings_refresh after insert on public.ratings
  for each row execute function public.refresh_rating();

-- Nobody can edit their own rating; only the rating trigger above (or an admin) changes it.
create or replace function public.guard_profile_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not is_privileged() and (new.role is distinct from old.role or new.blocked is distinct from old.blocked) then
    raise exception 'Only an admin can change role or blocked status';
  end if;
  if not is_privileged() and coalesce(current_setting('app.rating_refresh', true), 'off') <> 'on'
     and (new.rating_avg is distinct from old.rating_avg or new.rating_count is distinct from old.rating_count) then
    raise exception 'Ratings cannot be edited';
  end if;
  return new;
end $$;

-- The rider rates her driver, or the driver rates the rider, after a completed trip. Once each.
create or replace function public.rate_ride(ride uuid, stars int, comment text default null) returns ratings
language plpgsql security definer set search_path = public as $$
declare r rides; other uuid; out_row ratings;
begin
  select * into r from rides where id = ride;
  if r.id is null or r.status <> 'completed' then raise exception 'You can rate only a completed trip'; end if;
  if r.rider_id = auth.uid() then other := r.driver_id;
  elsif r.driver_id = auth.uid() then other := r.rider_id;
  else raise exception 'Not your trip';
  end if;
  if stars is null or stars < 1 or stars > 5 then raise exception 'Choose 1 to 5 stars'; end if;
  insert into ratings (ride_id, rater_id, ratee_id, stars, comment)
    values (ride, auth.uid(), other, stars, nullif(trim(comment), ''))
    returning * into out_row;
  return out_row;
exception when unique_violation then
  raise exception 'You already rated this trip';
end $$;

-- ============ Payments ============
-- The driver confirms she received the agreed fare.
create or replace function public.confirm_payment(ride uuid) returns rides
language plpgsql security definer set search_path = public as $$
declare r rides;
begin
  update rides set paid = true, paid_at = now()
    where id = ride and driver_id = auth.uid() and status = 'completed' and not paid
    returning * into r;
  if r.id is null then raise exception 'Trip not found, not finished, or already marked paid'; end if;
  return r;
end $$;

-- Admin can mark a trip paid too (e.g. after sorting out a dispute).
create or replace function public.admin_mark_paid(ride uuid) returns rides
language plpgsql security definer set search_path = public as $$
declare r rides;
begin
  if not is_admin() then raise exception 'Admins only'; end if;
  update rides set paid = true, paid_at = now() where id = ride and status = 'completed' returning * into r;
  return r;
end $$;

-- Remind the driver to confirm payment when a trip ends.
create or replace function public.notify_payment_due() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'completed' and old.status is distinct from 'completed' then
    perform push(array[new.driver_id], 'Confirm payment',
      format('Did you receive N$%s for booking %s?', new.fare::int, new.code),
      jsonb_build_object('ride', new.id, 'screen', 'driver'));
  end if;
  return new;
end $$;

create trigger rides_payment_due after update of status on public.rides
  for each row execute function public.notify_payment_due();
