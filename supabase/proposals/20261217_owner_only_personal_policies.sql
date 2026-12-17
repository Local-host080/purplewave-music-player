-- Applied to Test_purplewave (txoezowtmrhrltnkzpsw) on 2026-12-17, as migration
-- `owner_only_personal_policies`. Applied to production (lilwdyxusazhmdijhxzc) on
-- 2026-12-17 with the owner's approval, as migration of the same name.
-- This file is intentionally not in Supabase's active migrations directory.
--
-- Personal Mode data becomes owner-only for every signed-in user. Before this,
-- these policies also required the user to be on the two-person Together Mode
-- allowlist, so other users could not save Personal playback or preferences.
--   * pw_user_preferences: SELECT, INSERT, UPDATE policies -> user_id = auth.uid()
--   * pw_personal_playback: SELECT, INSERT, UPDATE policies -> user_id = auth.uid()
--   * pw_favorites: new UPDATE policy pw_favorites_update_own (authenticated,
--     owner-only), so a favourite can be re-saved with upsert.
-- Unchanged: the other pw_favorites policies (select, insert, delete), all
-- pw_listening_history policies, and every Together Mode room policy.
-- ALTER POLICY keeps each policy's command, roles and permissive setting; only
-- the expressions change. It fails (and the transaction rolls back) if a policy
-- name does not exist.
--
-- Rollbacks: 20261217_owner_only_personal_policies.rollback.sql holds the
-- Test_purplewave definitions; ...production.rollback.sql holds production's,
-- recorded with the query at the end of this file before applying.

begin;

alter policy pw_preferences_select_own on public.pw_user_preferences using (user_id = auth.uid());
alter policy pw_preferences_insert_own on public.pw_user_preferences with check (user_id = auth.uid());
alter policy pw_preferences_update_own on public.pw_user_preferences using (user_id = auth.uid()) with check (user_id = auth.uid());

alter policy pw_playback_select_own on public.pw_personal_playback using (user_id = auth.uid());
alter policy pw_playback_insert_own on public.pw_personal_playback with check (user_id = auth.uid());
alter policy pw_playback_update_own on public.pw_personal_playback using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy pw_favorites_update_own on public.pw_favorites for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

commit;

-- Check (run before and after): the policies on the affected tables.
select c.relname as table_name, p.polname,
  case p.polcmd when 'r' then 'SELECT' when 'a' then 'INSERT' when 'w' then 'UPDATE'
    when 'd' then 'DELETE' when '*' then 'ALL' end as cmd,
  p.polpermissive as permissive,
  array(select rolname from pg_roles where oid = any (p.polroles)) as roles,
  pg_get_expr(p.polqual, p.polrelid) as using_expr,
  pg_get_expr(p.polwithcheck, p.polrelid) as check_expr
from pg_policy p
join pg_class c on c.oid = p.polrelid
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in ('pw_user_preferences', 'pw_personal_playback', 'pw_favorites', 'pw_listening_history')
order by c.relname, p.polname;
