-- Undo 014_admin_safety.sql. No data is lost: the new incident columns, the case notes and the audit log stay.
-- The incidents_guard trigger also stays, so the status keeps following the old resolved flag that the
-- Classic screen sets again after this undo.
drop function if exists public.admin_incidents_list(text, text, text, int);
drop function if exists public.admin_incident_detail(uuid);
drop function if exists public.admin_incident_update(uuid, text, text, uuid, text);
drop function if exists public.admin_incident_add_note(uuid, text);
drop function if exists public.admin_reveal_incident_contact(uuid, text, text);
drop function if exists public.safety_handlers();
drop function if exists public.incident_outcome_label(text);

-- The rules from schema.sql.
drop policy if exists "read own reports" on public.incidents;
create policy "read own reports" on public.incidents for select using (reporter_id = auth.uid() or is_admin());
drop policy if exists "admin resolves" on public.incidents;
create policy "admin resolves" on public.incidents for update using (is_admin());

-- The SOS push from schema.sql (every profile marked admin).
create or replace function public.notify_sos() returns trigger
language plpgsql security definer set search_path = public as $$
declare who text;
begin
  if new.kind = 'sos' then
    select full_name into who from profiles where id = new.reporter_id;
    perform push(array(select id from profiles where role = 'admin'), 'SOS', format('%s needs help. Open the app now.', who),
      jsonb_build_object('screen', 'admin'));
  end if;
  return new;
end $$;
