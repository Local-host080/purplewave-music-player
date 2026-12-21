-- Undo 20261221_test_shared_playlist_delete.sql on Test_purplewave: back to creator-only deletes.

begin;

drop policy pw_personal_playlists_delete_own_or_room on public.pw_personal_playlists;
create policy pw_personal_playlists_delete_own on public.pw_personal_playlists
  for delete to authenticated
  using (user_id = auth.uid());

commit;
