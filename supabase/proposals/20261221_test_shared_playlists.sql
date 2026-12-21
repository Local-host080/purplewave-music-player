-- Applied to Test_purplewave (txoezowtmrhrltnkzpsw) only, as migration
-- `shared_playlists`, at the owner's request (2026-12-21). Never run on production
-- without separate approval.
--
-- Playlists were kept only in each browser's localStorage, so they could not be
-- shared. The unused pw_personal_playlists / pw_personal_playlist_tracks tables
-- (both empty; ids are already identity columns) now hold them. A playlist with room_id set is shared with the
-- members of that Together room: they can see it and add or remove songs. Room
-- membership is not repeated here: the policies look the room up in pw_room,
-- whose own RLS only shows a room to its members. Only the creator can rename,
-- share/unshare or delete a playlist.

begin;

alter table public.pw_personal_playlists
  add column room_id text references public.pw_room(id);
alter table public.pw_personal_playlist_tracks
  drop constraint pw_personal_playlist_tracks_playlist_id_fkey,
  add constraint pw_personal_playlist_tracks_playlist_id_fkey
    foreign key (playlist_id) references public.pw_personal_playlists(id) on delete cascade,
  add constraint pw_personal_playlist_tracks_playlist_video_key unique (playlist_id, video_id);

create index pw_personal_playlists_user_id_idx on public.pw_personal_playlists (user_id);
create index pw_personal_playlists_room_id_idx on public.pw_personal_playlists (room_id);

grant usage on sequence public.pw_personal_playlists_id_seq, public.pw_personal_playlist_tracks_id_seq to authenticated;

drop policy pw_personal_playlists_select_own on public.pw_personal_playlists;
drop policy pw_personal_playlists_insert_own on public.pw_personal_playlists;
drop policy pw_personal_playlists_update_own on public.pw_personal_playlists;

create policy pw_personal_playlists_select_own_or_room on public.pw_personal_playlists
  for select to authenticated
  using (user_id = auth.uid()
    or (room_id is not null and exists (select 1 from public.pw_room r where r.id = room_id)));
create policy pw_personal_playlists_insert_own on public.pw_personal_playlists
  for insert to authenticated
  with check (user_id = auth.uid()
    and (room_id is null or exists (select 1 from public.pw_room r where r.id = room_id)));
create policy pw_personal_playlists_update_own on public.pw_personal_playlists
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid()
    and (room_id is null or exists (select 1 from public.pw_room r where r.id = room_id)));
-- pw_personal_playlists_delete_own (creator only) is unchanged.

drop policy pw_playlist_tracks_select_own on public.pw_personal_playlist_tracks;
drop policy pw_playlist_tracks_insert_own on public.pw_personal_playlist_tracks;
drop policy pw_playlist_tracks_delete_own on public.pw_personal_playlist_tracks;

-- The subquery runs under pw_personal_playlists' RLS, so "visible" means own or shared with my room.
create policy pw_playlist_tracks_select_visible on public.pw_personal_playlist_tracks
  for select to authenticated
  using (exists (select 1 from public.pw_personal_playlists p where p.id = playlist_id));
create policy pw_playlist_tracks_insert_visible on public.pw_personal_playlist_tracks
  for insert to authenticated
  with check (exists (select 1 from public.pw_personal_playlists p where p.id = playlist_id));
create policy pw_playlist_tracks_delete_visible on public.pw_personal_playlist_tracks
  for delete to authenticated
  using (exists (select 1 from public.pw_personal_playlists p where p.id = playlist_id));

commit;
