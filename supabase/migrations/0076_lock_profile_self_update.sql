-- =============================================================================
-- Lock self-service profile edits to a whitelist (final audit fix)
--
-- Problem: profiles_update lets any user update their own row. Only `role` was
-- pinned, so an employee could change their own company_id, is_active,
-- hr_notes, national_id, etc. with a direct API call.
--
-- Fix: extend profiles_lock_privileged_columns():
--   1. Existing superadmin-only checks stay exactly as they were (they also run
--      for service-role calls, where auth.uid() is null, same as before).
--   2. When a non-admin edits THEIR OWN row, only whitelisted columns may change.
--   md_admin / owner / superadmin and edits on other users' rows are unaffected.
-- =============================================================================

create or replace function public.profiles_lock_privileged_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  -- Columns a user may change on their own profile.
  v_self_editable constant text[] := array['full_name', 'phone', 'job_title', 'avatar_url'];
begin
  if public.current_is_super_admin() then
    return new;
  end if;

  if new.testing_access_enabled is distinct from old.testing_access_enabled then
    raise exception 'only superadmins can change testing_access_enabled';
  end if;

  if new.is_super_admin is distinct from old.is_super_admin then
    raise exception 'only superadmins can change is_super_admin';
  end if;

  -- Self-edit by a non-admin: only whitelisted columns may change.
  if auth.uid() is not null
     and old.id = auth.uid()
     and not (public.current_role() = 'md_admin'::user_role or public.current_is_owner())
  then
    if (to_jsonb(new) - v_self_editable) is distinct from (to_jsonb(old) - v_self_editable) then
      raise exception 'cannot change protected profile fields';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists profiles_lock_privileged_columns on public.profiles;
create trigger profiles_lock_privileged_columns
  before update on public.profiles
  for each row execute function public.profiles_lock_privileged_columns();

revoke all on function public.profiles_lock_privileged_columns() from public;
