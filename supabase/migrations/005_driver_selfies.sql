-- ============================================================================================
-- Driver selfies
-- Run AFTER schema.sql and migrations 002-004 (SQL Editor > New query > paste > Run).
--
-- * Every driver uploads a selfie. An admin compares it with her ID/permit before approving.
-- * Riders see the selfie on each offer and during the trip, so they can check who is driving.
-- * Photos live in a PRIVATE storage bucket. Only the driver, admins, and riders she is
--   offering to or driving can open them (the app gets a short-lived signed link).
-- * A new selfie sends the driver back to review, like changing a document.
-- * A driver cannot be approved without a selfie.
-- ============================================================================================

alter table public.drivers
  add column selfie_path text,
  add column selfie_at timestamptz;

-- Private bucket, images only, max 5 MB.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('driver-selfies', 'driver-selfies', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

-- Who may see a driver's selfie.
create or replace function public.can_see_driver(driver uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select driver = auth.uid()
      or is_admin()
      or exists (select 1 from rides r where r.driver_id = driver and r.rider_id = auth.uid())
      or exists (select 1 from ride_offers o join rides r on r.id = o.ride_id
                 where o.driver_id = driver and r.rider_id = auth.uid() and r.status = 'requested');
$$;

-- Files are stored as <driver id>/<anything>.jpg
create policy "driver uploads own selfie" on storage.objects for insert to authenticated
  with check (bucket_id = 'driver-selfies' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "driver replaces own selfie" on storage.objects for update to authenticated
  using (bucket_id = 'driver-selfies' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "driver deletes own selfie" on storage.objects for delete to authenticated
  using (bucket_id = 'driver-selfies' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "selfie visible to driver, admins and her riders" on storage.objects for select to authenticated
  using (bucket_id = 'driver-selfies' and public.can_see_driver(((storage.foldername(name))[1])::uuid));

create or replace function public.guard_driver_selfie() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not is_privileged() then
    if new.selfie_path is distinct from (case when tg_op = 'UPDATE' then old.selfie_path end) then
      if new.selfie_path is null or new.selfie_path not like new.id::text || '/%' then
        raise exception 'Upload your selfie from the app';
      end if;
      new.selfie_at := now();
      if tg_op = 'UPDATE' then
        new.status := 'pending';
        new.approved_at := null;
        new.is_online := false;
      end if;
    end if;
  elsif new.status = 'approved' and (tg_op = 'INSERT' or old.status <> 'approved') and new.selfie_path is null then
    raise exception 'Cannot approve: the driver has not uploaded a selfie';
  end if;
  return new;
end $$;

create trigger drivers_selfie_guard before insert or update on public.drivers
  for each row execute function public.guard_driver_selfie();
