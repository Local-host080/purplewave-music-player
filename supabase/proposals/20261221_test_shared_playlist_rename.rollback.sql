-- Undo 20261221_test_shared_playlist_rename.sql on Test_purplewave: back to creator-only updates.

begin;

drop trigger pw_personal_playlists_guard_update on public.pw_personal_playlists;
drop function public.pw_personal_playlists_guard_update();
drop policy pw_personal_playlists_update_own_or_room on public.pw_personal_playlists;
create policy pw_personal_playlists_update_own on public.pw_personal_playlists
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid()
    and (room_id is null or exists (select 1 from public.pw_room r where r.id = room_id)));

commit;
