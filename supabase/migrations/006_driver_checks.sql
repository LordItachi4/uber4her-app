-- ============================================================================================
-- Stronger driver identity and safety checks
-- Run AFTER schema.sql and migrations 002-005.
--
-- * Drivers give their Namibian ID number (11 digits) and driver's licence expiry.
--   One account per ID number and per number plate.
-- * A driver can take rides only while her driver's licence is valid too (as well as the permit,
--   PrDP, roadworthy and insurance).
-- * An admin can approve only if the police clearance is less than 6 months old, the driver is
--   at least 21 (from the ID number), and there is a selfie (005).
-- * Changing the ID number or licence sends the driver back to review, like other documents.
-- * Every approval, suspension and return to review is recorded in driver_reviews.
-- ============================================================================================

alter table public.drivers
  add column id_number text check (id_number is null or id_number ~ '^[0-9]{11}$'),
  add column licence_expiry date,
  add column approved_by uuid references public.profiles;

create unique index drivers_id_number_key on public.drivers (id_number) where id_number is not null;
create unique index drivers_plate_key on public.drivers (upper(replace(plate, ' ', '')));

-- Date of birth from a Namibian ID number (first 6 digits are YYMMDD).
create or replace function public.id_birth_date(id text) returns date
language plpgsql immutable as $$
declare yy int; d date;
begin
  if id !~ '^[0-9]{11}$' then return null; end if;
  yy := substr(id, 1, 2)::int;
  begin
    d := make_date(case when yy > extract(year from current_date)::int % 100 then 1900 + yy else 2000 + yy end,
                   substr(id, 3, 2)::int, substr(id, 5, 2)::int);
  exception when others then return null;
  end;
  return d;
end $$;

-- Eligible = approved, not blocked, and every document (now including the licence) still valid.
create or replace function public.driver_is_eligible(uid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from drivers d join profiles p on p.id = d.id
    where d.id = uid and d.status = 'approved' and not p.blocked
      and d.permit_expiry >= current_date
      and d.prdp_expiry >= current_date
      and d.roadworthy_expiry >= current_date
      and d.insurance_expiry >= current_date
      and d.licence_expiry >= current_date
  );
$$;

create or replace function public.guard_driver_checks() returns trigger
language plpgsql security definer set search_path = public as $$
declare born date;
begin
  if not is_privileged() then
    if tg_op = 'UPDATE' and (new.id_number, new.licence_expiry) is distinct from (old.id_number, old.licence_expiry) then
      new.status := 'pending';
      new.approved_at := null;
      new.is_online := false;
    end if;
    if new.approved_by is distinct from (case when tg_op = 'UPDATE' then old.approved_by end) then
      raise exception 'Only an admin can change driver approval';
    end if;
  elsif new.status = 'approved' and (tg_op = 'INSERT' or old.status <> 'approved') then
    born := id_birth_date(new.id_number);
    if born is null then raise exception 'Cannot approve: add a valid 11-digit ID number'; end if;
    if born > current_date - interval '21 years' then raise exception 'Cannot approve: drivers must be at least 21'; end if;
    if new.licence_expiry is null or new.licence_expiry < current_date then
      raise exception 'Cannot approve: the driver''s licence is missing or expired';
    end if;
    if new.police_clearance_date < current_date - interval '6 months' then
      raise exception 'Cannot approve: the police clearance is older than 6 months';
    end if;
    new.approved_by := auth.uid();
  end if;
  return new;
end $$;

-- Named to run after drivers_guard (triggers fire in name order).
create trigger drivers_guard_checks before insert or update on public.drivers
  for each row execute function public.guard_driver_checks();

-- Review history.
create table public.driver_reviews (
  id bigserial primary key,
  driver_id uuid not null references public.drivers on delete cascade,
  status text not null,
  note text,
  reviewed_by uuid,
  created_at timestamptz not null default now()
);
alter table public.driver_reviews enable row level security;
create policy "admins and the driver read reviews" on driver_reviews for select using (is_admin() or driver_id = auth.uid());

create or replace function public.log_driver_review() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    insert into driver_reviews (driver_id, status, note, reviewed_by) values (new.id, new.status, new.admin_note, auth.uid());
  end if;
  return new;
end $$;
create trigger drivers_log_review after insert or update of status on public.drivers
  for each row execute function public.log_driver_review();
