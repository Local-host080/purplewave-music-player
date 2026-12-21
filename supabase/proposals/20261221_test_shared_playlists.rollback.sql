-- Undo 20261221_test_shared_playlists.sql on Test_purplewave. Deletes every playlist.

begin;

delete from public.pw_personal_playlist_tracks;
delete from public.pw_personal_playlists;

drop policy pw_playlist_tracks_select_visible on public.pw_personal_playlist_tracks;
drop policy pw_playlist_tracks_insert_visible on public.pw_personal_playlist_tracks;
drop policy pw_playlist_tracks_delete_visible on public.pw_personal_playlist_tracks;
create policy pw_playlist_tracks_select_own on public.pw_personal_playlist_tracks for select to authenticated
  using (exists (select 1 from public.pw_personal_playlists p where p.id = playlist_id and p.user_id = auth.uid()));
create policy pw_playlist_tracks_insert_own on public.pw_personal_playlist_tracks for insert to authenticated
  with check (exists (select 1 from public.pw_personal_playlists p where p.id = playlist_id and p.user_id = auth.uid()));
create policy pw_playlist_tracks_delete_own on public.pw_personal_playlist_tracks for delete to authenticated
  using (exists (select 1 from public.pw_personal_playlists p where p.id = playlist_id and p.user_id = auth.uid()));

drop policy pw_personal_playlists_select_own_or_room on public.pw_personal_playlists;
drop policy pw_personal_playlists_insert_own on public.pw_personal_playlists;
drop policy pw_personal_playlists_update_own on public.pw_personal_playlists;
create policy pw_personal_playlists_select_own on public.pw_personal_playlists for select to authenticated using (user_id = auth.uid());
create policy pw_personal_playlists_insert_own on public.pw_personal_playlists for insert to authenticated with check (user_id = auth.uid());
create policy pw_personal_playlists_update_own on public.pw_personal_playlists for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop index public.pw_personal_playlists_room_id_idx;
drop index public.pw_personal_playlists_user_id_idx;
alter table public.pw_personal_playlist_tracks
  drop constraint pw_personal_playlist_tracks_playlist_video_key,
  drop constraint pw_personal_playlist_tracks_playlist_id_fkey,
  add constraint pw_personal_playlist_tracks_playlist_id_fkey
    foreign key (playlist_id) references public.pw_personal_playlists(id);
alter table public.pw_personal_playlists
  drop column room_id;

commit;
