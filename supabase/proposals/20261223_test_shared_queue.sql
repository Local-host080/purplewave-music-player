-- Applied to Test_purplewave (txoezowtmrhrltnkzpsw) only on 2026-12-23, as migration `shared_queue`, with the
-- owner's approval. Never run on production without separate approval.
--
-- One queue per Together room, shared by its two members. It uses the pw_shared_queue table that has
-- been here since the start but was never used (no rows, no code): it had no room, let only the two
-- testers in, and let either of them delete anything.
--
-- * Members read the queue directly; room membership is looked up in pw_room, whose own RLS shows a
--   room only to its members. All writes go through functions, as they do for pw_room.
-- * Every change locks the room's row first, so simultaneous changes happen one after the other and the
--   order is the order of `id`. Each raises pw_room.queue_rev, which reaches both devices over the live
--   room subscription they already have. command_seq and updated_at stay as they are, so a queue
--   change is never mistaken for a playback command.
-- * Starting a song takes it out of the queue in the same transaction as the room's new song.
-- * An entry that was played or removed is emptied (no song, no title) and hidden, and deleted by the
--   next add a day later. Until then its request ID stops a repeated request from adding the song again.

begin;

alter table public.pw_room add column queue_rev bigint not null default 0;

alter table public.pw_shared_queue
  add column room_id text not null references public.pw_room(id),
  add column request_id text not null,
  add column ended_at timestamptz,
  add constraint pw_shared_queue_request_key unique (room_id, request_id);
create unique index pw_shared_queue_waiting_song_key on public.pw_shared_queue (room_id, video_id) where ended_at is null;

drop policy pw_shared_queue_select_members on public.pw_shared_queue;
drop policy pw_shared_queue_insert_members on public.pw_shared_queue;
drop policy pw_shared_queue_delete_members on public.pw_shared_queue;
create policy pw_shared_queue_select_room on public.pw_shared_queue
  for select to authenticated
  using (ended_at is null and exists (select 1 from public.pw_room r where r.id = room_id));
revoke all on public.pw_shared_queue from public, anon, authenticated;
grant select on public.pw_shared_queue to authenticated;

-- The caller's own room, or null. The same accounts as before, now written once for all three functions.
create function public.pw_own_room() returns text
language sql stable set search_path to 'pg_catalog', 'public' as $function$
  select case
    when auth.uid() in ('221500ab-9ba4-494b-8de0-77fbdd19d1c0','c90f60e2-fd86-4f6c-93cc-d2d7ec31f8c1') then 'purplewave-private'
    when auth.uid() in ('d7556f6b-5b54-4fb0-a1fa-358c7d611e3f','98f1aa6d-ff4e-40c0-871d-a602233029df') then 'purplewave-testers'
  end
$function$;

-- Answers 'added', 'already' (this song is waiting in the queue), 'repeat' (this request was handled
-- before, whatever became of the song) or 'full'.
create function public.pw_add_to_room_queue(p_room_id text, p_request_id text, p_video_id text, p_title text, p_artist text)
returns text language plpgsql security definer set search_path to 'pg_catalog', 'public' as $function$
declare
  v_room text := public.pw_own_room();
begin
  if v_room is null then raise exception 'Unauthorized PurpleWave account' using errcode = '42501'; end if;
  if p_room_id is distinct from v_room then raise exception 'Invalid room ID' using errcode = '42501'; end if;
  if p_request_id is null or p_request_id !~ '^[A-Za-z0-9_-]{1,100}$' then raise exception 'Invalid request ID'; end if;
  if p_video_id is null or p_video_id !~ '^[A-Za-z0-9_-]{11}$' then raise exception 'Invalid video ID'; end if;
  if coalesce(btrim(p_title), '') = '' then raise exception 'Invalid title'; end if;

  perform 1 from public.pw_room where id = v_room for update;
  if not found then raise exception 'PurpleWave room not found'; end if;

  if exists (select 1 from public.pw_shared_queue where room_id = v_room and request_id = p_request_id) then return 'repeat'; end if;
  if exists (select 1 from public.pw_shared_queue where room_id = v_room and video_id = p_video_id and ended_at is null) then return 'already'; end if;
  if (select count(*) from public.pw_shared_queue where room_id = v_room and ended_at is null) >= 100 then return 'full'; end if;

  delete from public.pw_shared_queue where room_id = v_room and ended_at < now() - interval '1 day';
  insert into public.pw_shared_queue (room_id, request_id, added_by, video_id, title, artist)
  values (v_room, p_request_id, auth.uid(), p_video_id, left(btrim(p_title), 200), left(btrim(coalesce(p_artist, '')), 100));
  update public.pw_room set queue_rev = queue_rev + 1 where id = v_room;
  return 'added';
end;
$function$;

-- Only the member who added a song can remove it. Answers 'removed', or 'gone' if it was already played
-- or removed (or was never in this room).
create function public.pw_remove_from_room_queue(p_room_id text, p_entry_id bigint)
returns text language plpgsql security definer set search_path to 'pg_catalog', 'public' as $function$
declare
  v_room text := public.pw_own_room();
  v_added_by uuid;
begin
  if v_room is null then raise exception 'Unauthorized PurpleWave account' using errcode = '42501'; end if;
  if p_room_id is distinct from v_room then raise exception 'Invalid room ID' using errcode = '42501'; end if;

  perform 1 from public.pw_room where id = v_room for update;
  select added_by into v_added_by from public.pw_shared_queue where id = p_entry_id and room_id = v_room and ended_at is null;
  if not found then return 'gone'; end if;
  if v_added_by <> auth.uid() then raise exception 'Only the member who added a song can remove it' using errcode = '42501'; end if;

  update public.pw_shared_queue set ended_at = now(), video_id = '', title = '', artist = null where id = p_entry_id;
  update public.pw_room set queue_rev = queue_rev + 1 where id = v_room;
  return 'removed';
end;
$function$;

-- pw_publish_room_command as it was, with two additions:
-- 1. p_queue_entry_id: Next and the end of a song name the queue entry they are about to play. If it is
--    gone by then (removed, or the other device was first), the command is refused and changes nothing.
-- 2. A song that starts leaves the queue, whoever started it and however.
-- The new parameter has a default, so an app that does not send it works as before.
drop function public.pw_publish_room_command(text, text, double precision, boolean, text, text);
create function public.pw_publish_room_command(p_room_id text, p_video_id text, p_position double precision, p_is_playing boolean, p_command_type text, p_command_id text, p_queue_entry_id bigint default null)
returns setof public.pw_room language plpgsql security definer set search_path to 'pg_catalog', 'public' as $function$
declare
  v_room text := public.pw_own_room();
  v_taken int := 0;
begin
  if v_room is null then
    raise exception 'Unauthorized PurpleWave account';
  end if;
  if p_room_id is distinct from v_room then
    raise exception 'Invalid room ID';
  end if;
  if p_command_type is null or p_command_type not in ('track','play_pause','seek','playback') then
    raise exception 'Invalid command type';
  end if;
  if p_video_id is not null and p_video_id !~ '^[A-Za-z0-9_-]{11}$' then
    raise exception 'Invalid video ID';
  end if;
  if p_position is null or p_position::text in ('NaN','Infinity','-Infinity') or p_position < 0 or p_position > 604800 then
    raise exception 'Invalid playback position';
  end if;
  if p_is_playing is null then
    raise exception 'Invalid playback state';
  end if;
  if p_command_id is null or length(p_command_id) < 1 or length(p_command_id) > 100 or p_command_id !~ '^[A-Za-z0-9_-]+$' then
    raise exception 'Invalid command ID';
  end if;

  perform 1 from public.pw_room where id = v_room for update;
  if not found then
    raise exception 'PurpleWave room not found';
  end if;
  if p_queue_entry_id is not null and not exists (
    select 1 from public.pw_shared_queue where id = p_queue_entry_id and room_id = v_room and video_id = p_video_id and ended_at is null
  ) then
    raise exception 'Queue entry is gone' using errcode = 'PW001';
  end if;
  if p_command_type = 'track' then
    update public.pw_shared_queue set ended_at = now(), video_id = '', title = '', artist = null
    where room_id = v_room and video_id = p_video_id and ended_at is null;
    get diagnostics v_taken = row_count;
  end if;

  return query
  update public.pw_room set
    current_video_id = p_video_id, playback_position = p_position, is_playing = p_is_playing,
    command_id = p_command_id, command_seq = command_seq + 1, command_by = auth.uid(),
    command_type = p_command_type, command_at = now(), updated_at = now(),
    queue_rev = queue_rev + v_taken
  where id = v_room returning *;
end;
$function$;

revoke all on function public.pw_own_room() from public, anon, authenticated;
revoke all on function public.pw_add_to_room_queue(text, text, text, text, text) from public, anon;
revoke all on function public.pw_remove_from_room_queue(text, bigint) from public, anon;
revoke all on function public.pw_publish_room_command(text, text, double precision, boolean, text, text, bigint) from public, anon;
grant execute on function public.pw_add_to_room_queue(text, text, text, text, text) to authenticated, service_role;
grant execute on function public.pw_remove_from_room_queue(text, bigint) to authenticated, service_role;
grant execute on function public.pw_publish_room_command(text, text, double precision, boolean, text, text, bigint) to authenticated, service_role;

commit;
