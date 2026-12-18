-- Test_purplewave only. Restores the broad grants that existed before
-- 20261217_test_least_privilege_grants.sql.
begin;
grant execute on function public.rls_auto_enable() to public, anon, authenticated;
grant all on public.pw_room, public.pw_playlist, public.pw_user_preferences,
  public.pw_personal_playback, public.pw_favorites, public.pw_shared_favorites,
  public.pw_personal_playlists, public.pw_personal_playlist_tracks,
  public.pw_listening_history, public.pw_presence, public.pw_shared_queue,
  public.pw_watch_consents, public.pw_login_events
  to anon, authenticated;
commit;
