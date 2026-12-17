-- Reverses exactly what 20261217_owner_only_personal_policies.sql changes, on
-- Test_purplewave (txoezowtmrhrltnkzpsw). Nothing else is touched.
--
-- The expressions below are the Test_purplewave definitions recorded from the
-- catalog immediately before the change (2026-12-17). The two UUIDs are
-- Test_purplewave's Together Mode testers. They are NOT production's values: for
-- production, write the rollback from production's own definitions, recorded with
-- the check query in the proposal before applying it.

begin;

alter policy pw_preferences_select_own on public.pw_user_preferences
  using ((user_id = auth.uid()) and (auth.uid() = any (array['d7556f6b-5b54-4fb0-a1fa-358c7d611e3f'::uuid, '98f1aa6d-ff4e-40c0-871d-a602233029df'::uuid])));
alter policy pw_preferences_insert_own on public.pw_user_preferences
  with check ((user_id = auth.uid()) and (auth.uid() = any (array['d7556f6b-5b54-4fb0-a1fa-358c7d611e3f'::uuid, '98f1aa6d-ff4e-40c0-871d-a602233029df'::uuid])));
alter policy pw_preferences_update_own on public.pw_user_preferences
  using ((user_id = auth.uid()) and (auth.uid() = any (array['d7556f6b-5b54-4fb0-a1fa-358c7d611e3f'::uuid, '98f1aa6d-ff4e-40c0-871d-a602233029df'::uuid])))
  with check ((user_id = auth.uid()) and (auth.uid() = any (array['d7556f6b-5b54-4fb0-a1fa-358c7d611e3f'::uuid, '98f1aa6d-ff4e-40c0-871d-a602233029df'::uuid])));

alter policy pw_playback_select_own on public.pw_personal_playback
  using ((user_id = auth.uid()) and (auth.uid() = any (array['d7556f6b-5b54-4fb0-a1fa-358c7d611e3f'::uuid, '98f1aa6d-ff4e-40c0-871d-a602233029df'::uuid])));
alter policy pw_playback_insert_own on public.pw_personal_playback
  with check ((user_id = auth.uid()) and (auth.uid() = any (array['d7556f6b-5b54-4fb0-a1fa-358c7d611e3f'::uuid, '98f1aa6d-ff4e-40c0-871d-a602233029df'::uuid])));
alter policy pw_playback_update_own on public.pw_personal_playback
  using ((user_id = auth.uid()) and (auth.uid() = any (array['d7556f6b-5b54-4fb0-a1fa-358c7d611e3f'::uuid, '98f1aa6d-ff4e-40c0-871d-a602233029df'::uuid])))
  with check ((user_id = auth.uid()) and (auth.uid() = any (array['d7556f6b-5b54-4fb0-a1fa-358c7d611e3f'::uuid, '98f1aa6d-ff4e-40c0-871d-a602233029df'::uuid])));

drop policy if exists pw_favorites_update_own on public.pw_favorites;

commit;
