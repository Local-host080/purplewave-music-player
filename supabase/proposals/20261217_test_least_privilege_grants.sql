-- Applied to Test_purplewave (txoezowtmrhrltnkzpsw) on 2026-12-17, as migration
-- `least_privilege_grants_and_rls_auto_enable`. Test only: production's table
-- grants already match (read on 2026-12-17) and it has no rls_auto_enable().
--
-- Test_purplewave granted anon and authenticated every privilege on the tables,
-- so a room member could write pw_room directly, bypassing the checks in
-- pw_publish_room_command. rls_auto_enable() was also executable through the API.
-- The ensure_rls event trigger still fires without that EXECUTE privilege.

begin;

revoke execute on function public.rls_auto_enable() from public, anon, authenticated;

revoke all on all tables in schema public from anon, authenticated;
grant select on public.pw_room, public.pw_provider_settings to authenticated;
grant select, insert, delete on public.pw_playlist to authenticated;
grant insert on public.pw_login_events to authenticated;
grant select, insert, update, delete on
  public.pw_personal_playback, public.pw_favorites, public.pw_personal_playlists,
  public.pw_personal_playlist_tracks, public.pw_presence, public.pw_listening_history,
  public.pw_shared_favorites, public.pw_shared_queue, public.pw_user_preferences,
  public.pw_watch_consents
  to authenticated;

commit;
