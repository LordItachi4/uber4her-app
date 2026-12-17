-- Undo 016_admin_passengers.sql. No data is lost: the block history (account_actions) and the audit log stay.
drop function if exists public.admin_passengers_list(text, text, int);
drop function if exists public.admin_passenger_detail(uuid);
drop function if exists public.admin_set_blocked(uuid, boolean, text);
drop function if exists public.admin_reveal_passenger_phone(uuid, text);

-- The profile rule from schema.sql (admins may edit any profile directly).
drop policy if exists "edit own profile" on public.profiles;
create policy "edit own profile" on public.profiles for update using (id = auth.uid() or is_admin());
