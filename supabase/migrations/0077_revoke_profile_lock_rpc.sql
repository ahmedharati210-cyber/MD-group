-- =============================================================================
-- Follow-up to 0076: Supabase grants EXECUTE to anon/authenticated by default,
-- so `revoke ... from public` alone does not block RPC calls. This is a trigger
-- function; it is only meant to run from the trigger.
-- =============================================================================

revoke execute on function public.profiles_lock_privileged_columns() from anon, authenticated;
