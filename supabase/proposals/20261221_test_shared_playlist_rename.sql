-- Applied to Test_purplewave (txoezowtmrhrltnkzpsw) only, as migration
-- `shared_playlist_rename`, at the owner's request (2026-12-21). Never run on
-- production without separate approval. Builds on 20261221_test_shared_playlists.sql.
--
-- Both members of a Together room can rename a playlist shared with that room.
-- RLS cannot limit an update to some columns, so the policy lets a room member
-- update the row and a trigger keeps the rest fixed: nobody can change user_id,
-- and only the creator can change room_id (share or stop sharing).

begin;

drop policy pw_personal_playlists_update_own on public.pw_personal_playlists;
create policy pw_personal_playlists_update_own_or_room on public.pw_personal_playlists
  for update to authenticated
  using (user_id = auth.uid()
    or (room_id is not null and exists (select 1 from public.pw_room r where r.id = room_id)))
  with check (room_id is null and user_id = auth.uid()
    or (room_id is not null and exists (select 1 from public.pw_room r where r.id = room_id)));

create function public.pw_personal_playlists_guard_update() returns trigger
  language plpgsql set search_path = '' as $$
begin
  if new.user_id is distinct from old.user_id then
    raise exception 'A playlist''s creator cannot be changed';
  end if;
  if new.room_id is distinct from old.room_id and old.user_id is distinct from auth.uid() then
    raise exception 'Only the creator can share or stop sharing a playlist';
  end if;
  return new;
end $$;
revoke execute on function public.pw_personal_playlists_guard_update() from public, anon, authenticated;

create trigger pw_personal_playlists_guard_update
  before update on public.pw_personal_playlists
  for each row execute function public.pw_personal_playlists_guard_update();

commit;
