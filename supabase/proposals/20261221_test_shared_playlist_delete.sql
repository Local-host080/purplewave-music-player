-- Applied to Test_purplewave (txoezowtmrhrltnkzpsw) only, as migration
-- `shared_playlist_delete`, at the owner's request (2026-12-21). Never run on
-- production without separate approval. Builds on 20261221_test_shared_playlist_rename.sql.
--
-- Either member of a Together room can delete a playlist shared with that room
-- (it disappears for both). Private playlists stay deletable by their creator only.
-- Songs go with the playlist through the ON DELETE CASCADE foreign key.

begin;

drop policy pw_personal_playlists_delete_own on public.pw_personal_playlists;
create policy pw_personal_playlists_delete_own_or_room on public.pw_personal_playlists
  for delete to authenticated
  using (user_id = auth.uid()
    or (room_id is not null and exists (select 1 from public.pw_room r where r.id = room_id)));

commit;
