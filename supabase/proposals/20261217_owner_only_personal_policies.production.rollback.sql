-- Reverses exactly what 20261217_owner_only_personal_policies.sql changes, on
-- production (lilwdyxusazhmdijhxzc). Nothing else is touched.
--
-- The expressions below are production's definitions, read from pg_policies on
-- 2026-12-17 before any change was made. Every policy is PERMISSIVE, for role
-- authenticated; ALTER POLICY keeps both. The two UUIDs are production's
-- Together Mode accounts.
--
-- Before applying the proposal, run its check query again and confirm production
-- still matches these definitions. If it does not, rewrite this file first.
--
-- Not for Test_purplewave: use 20261217_owner_only_personal_policies.rollback.sql.

begin;

alter policy pw_preferences_select_own on public.pw_user_preferences
  using ((user_id = auth.uid()) and (auth.uid() = any (array['0f86bdcd-85bd-4f55-b91f-443ed3a5ef7b'::uuid, 'e976d007-5068-4093-bb3b-c469ee345ed4'::uuid])));
alter policy pw_preferences_insert_own on public.pw_user_preferences
  with check ((user_id = auth.uid()) and (auth.uid() = any (array['0f86bdcd-85bd-4f55-b91f-443ed3a5ef7b'::uuid, 'e976d007-5068-4093-bb3b-c469ee345ed4'::uuid])));
alter policy pw_preferences_update_own on public.pw_user_preferences
  using ((user_id = auth.uid()) and (auth.uid() = any (array['0f86bdcd-85bd-4f55-b91f-443ed3a5ef7b'::uuid, 'e976d007-5068-4093-bb3b-c469ee345ed4'::uuid])))
  with check ((user_id = auth.uid()) and (auth.uid() = any (array['0f86bdcd-85bd-4f55-b91f-443ed3a5ef7b'::uuid, 'e976d007-5068-4093-bb3b-c469ee345ed4'::uuid])));

alter policy pw_playback_select_own on public.pw_personal_playback
  using ((user_id = auth.uid()) and (auth.uid() = any (array['0f86bdcd-85bd-4f55-b91f-443ed3a5ef7b'::uuid, 'e976d007-5068-4093-bb3b-c469ee345ed4'::uuid])));
alter policy pw_playback_insert_own on public.pw_personal_playback
  with check ((user_id = auth.uid()) and (auth.uid() = any (array['0f86bdcd-85bd-4f55-b91f-443ed3a5ef7b'::uuid, 'e976d007-5068-4093-bb3b-c469ee345ed4'::uuid])));
alter policy pw_playback_update_own on public.pw_personal_playback
  using ((user_id = auth.uid()) and (auth.uid() = any (array['0f86bdcd-85bd-4f55-b91f-443ed3a5ef7b'::uuid, 'e976d007-5068-4093-bb3b-c469ee345ed4'::uuid])))
  with check ((user_id = auth.uid()) and (auth.uid() = any (array['0f86bdcd-85bd-4f55-b91f-443ed3a5ef7b'::uuid, 'e976d007-5068-4093-bb3b-c469ee345ed4'::uuid])));

-- pw_favorites_update_own does not exist in production before the proposal.
drop policy if exists pw_favorites_update_own on public.pw_favorites;

commit;
