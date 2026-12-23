-- Undoes 20261223_test_shared_queue.sql on Test_purplewave. The songs waiting in the queue are lost;
-- the room itself, its current song and its command order are kept.

begin;

drop function public.pw_add_to_room_queue(text, text, text, text, text);
drop function public.pw_remove_from_room_queue(text, bigint);
drop function public.pw_publish_room_command(text, text, double precision, boolean, text, text, bigint);
drop function public.pw_own_room();

-- As it was on 2026-12-23.
create function public.pw_publish_room_command(p_room_id text, p_video_id text, p_position double precision, p_is_playing boolean, p_command_type text, p_command_id text)
returns setof public.pw_room language plpgsql security definer set search_path to 'pg_catalog', 'public' as $function$
declare
  v_room text := case
    when auth.uid() in ('221500ab-9ba4-494b-8de0-77fbdd19d1c0','c90f60e2-fd86-4f6c-93cc-d2d7ec31f8c1') then 'purplewave-private'
    when auth.uid() in ('d7556f6b-5b54-4fb0-a1fa-358c7d611e3f','98f1aa6d-ff4e-40c0-871d-a602233029df') then 'purplewave-testers'
  end;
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
  return query
  update public.pw_room set
    current_video_id = p_video_id, playback_position = p_position, is_playing = p_is_playing,
    command_id = p_command_id, command_seq = command_seq + 1, command_by = auth.uid(),
    command_type = p_command_type, command_at = now(), updated_at = now()
  where id = v_room returning *;
  if not found then
    raise exception 'PurpleWave room not found';
  end if;
end;
$function$;
revoke all on function public.pw_publish_room_command(text, text, double precision, boolean, text, text) from public, anon;
grant execute on function public.pw_publish_room_command(text, text, double precision, boolean, text, text) to authenticated, service_role;

drop policy pw_shared_queue_select_room on public.pw_shared_queue;
delete from public.pw_shared_queue;
drop index public.pw_shared_queue_waiting_song_key;
alter table public.pw_shared_queue
  drop constraint pw_shared_queue_request_key,
  drop column room_id,
  drop column request_id,
  drop column ended_at;
alter table public.pw_room drop column queue_rev;

grant select, insert, update, delete on public.pw_shared_queue to authenticated;
create policy pw_shared_queue_select_members on public.pw_shared_queue for select to authenticated
  using (auth.uid() = any (array['d7556f6b-5b54-4fb0-a1fa-358c7d611e3f'::uuid, '98f1aa6d-ff4e-40c0-871d-a602233029df'::uuid]));
create policy pw_shared_queue_insert_members on public.pw_shared_queue for insert to authenticated
  with check (added_by = auth.uid() and auth.uid() = any (array['d7556f6b-5b54-4fb0-a1fa-358c7d611e3f'::uuid, '98f1aa6d-ff4e-40c0-871d-a602233029df'::uuid]));
create policy pw_shared_queue_delete_members on public.pw_shared_queue for delete to authenticated
  using (auth.uid() = any (array['d7556f6b-5b54-4fb0-a1fa-358c7d611e3f'::uuid, '98f1aa6d-ff4e-40c0-871d-a602233029df'::uuid]));

commit;
