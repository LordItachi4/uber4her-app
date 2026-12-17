-- Undo 013_admin_drivers.sql. No data is lost: driver_reviews and the audit log keep what was written.
drop function if exists public.admin_drivers_list(text, text, int);
drop function if exists public.admin_driver_detail(uuid);
drop function if exists public.admin_set_driver_status(uuid, text, text);
drop function if exists public.admin_reveal_driver(uuid, text, text);
drop function if exists public.driver_approval_problems(public.drivers);
drop function if exists public.mask_id_number(text);
drop function if exists public.mask_phone(text);
-- Give admins back direct updates on drivers (the rule from schema.sql).
drop policy if exists "driver updates own" on public.drivers;
create policy "driver or admin updates" on public.drivers for update using (id = auth.uid() or is_admin());
