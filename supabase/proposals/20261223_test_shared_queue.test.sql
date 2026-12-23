-- Rules of the shared queue (20261223_test_shared_queue.sql). Test_purplewave ONLY.
-- Run the whole file as ONE script: one transaction that ends in ROLLBACK, so no song is really queued
-- or played. On success the only result is ALL PW SHARED QUEUE TESTS PASSED; a failing check stops it with
-- "FAIL ...". After a FAIL, run `rollback;` once before anything else.

begin;

-- Runs one statement as an account and answers its result, or 'refused' when it is not allowed.
create function public.pw_test_as(api_role text, sub uuid, statement text) returns text language plpgsql as $$
declare
  result text;
begin
  perform set_config('role', api_role, true);
  perform set_config('request.jwt.claims', json_build_object('sub', sub, 'role', api_role)::text, true);
  begin
    execute statement into result;
  exception
    when insufficient_privilege then result := 'refused';
    when sqlstate 'PW001' then result := 'entry gone';
    when raise_exception then result := 'refused: ' || sqlerrm;
  end;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return result;
end;
$$;
create function public.pw_test_is(actual text, expected text, label text) returns void language plpgsql as $$
begin
  if actual is distinct from expected then raise exception 'FAIL %: expected %, got %', label, expected, actual; end if;
end;
$$;

do $$
declare
  owner_id   constant uuid := '221500ab-9ba4-494b-8de0-77fbdd19d1c0'; -- purplewave-private
  partner_id constant uuid := 'c90f60e2-fd86-4f6c-93cc-d2d7ec31f8c1'; -- purplewave-private
  tester_id  constant uuid := 'd7556f6b-5b54-4fb0-a1fa-358c7d611e3f'; -- purplewave-testers
  outsider   constant uuid := 'a0000000-0000-4000-8000-0000000000ff'; -- signed in, in no room
  add_song   constant text := 'select public.pw_add_to_room_queue(%L, %L, %L, %L, %L)';
  play_song  constant text := 'select command_seq from public.pw_publish_room_command(%L, %L, 0, true, ''track'', ''pw-test'', %s)';
  remove_it  constant text := 'select public.pw_remove_from_room_queue(%L, %s)';
  waiting    constant text := 'select coalesce(string_agg(video_id, '','' order by id), '''') from public.pw_shared_queue';
  room constant text := 'purplewave-private';
  before_room public.pw_room;
  after_room  public.pw_room;
  first_id bigint;
  second_id bigint;
begin
  update public.pw_shared_queue set ended_at = now(), video_id = '', title = '' where ended_at is null;
  select * into before_room from public.pw_room where id = room;

  -- Adding and reading.
  perform public.pw_test_is(public.pw_test_as('authenticated', owner_id, format(add_song, room, 'pw-t-1', 'song0000001', 'One', 'Artist')), 'added', 'the owner adds');
  perform public.pw_test_is(public.pw_test_as('authenticated', partner_id, format(add_song, room, 'pw-t-2', 'song0000002', 'Two', null)), 'added', 'the partner adds');
  perform public.pw_test_is(public.pw_test_as('authenticated', owner_id, waiting), 'song0000001,song0000002', 'the owner sees both, in order');
  perform public.pw_test_is(public.pw_test_as('authenticated', partner_id, waiting), 'song0000001,song0000002', 'the partner sees both, in order');
  select * into after_room from public.pw_room where id = room;
  perform public.pw_test_is((after_room.queue_rev - before_room.queue_rev)::text, '2', 'each change raises the revision');
  if (after_room.command_seq, after_room.updated_at, after_room.current_video_id) is distinct from (before_room.command_seq, before_room.updated_at, before_room.current_video_id) then
    raise exception 'FAIL a queue change does not touch playback';
  end if;
  if (select array_agg(added_by order by id) from public.pw_shared_queue where room_id = room and ended_at is null) <> array[owner_id, partner_id] then
    raise exception 'FAIL each entry records who added it';
  end if;

  -- Repeats.
  perform public.pw_test_is(public.pw_test_as('authenticated', owner_id, format(add_song, room, 'pw-t-1', 'song0000001', 'One', 'Artist')), 'repeat', 'a repeated request adds nothing');
  perform public.pw_test_is(public.pw_test_as('authenticated', partner_id, format(add_song, room, 'pw-t-3', 'song0000001', 'One', 'Artist')), 'already', 'a waiting song is not added twice');

  -- Who may do what.
  perform public.pw_test_is(public.pw_test_as('authenticated', outsider, waiting), '', 'an outsider sees nothing');
  perform public.pw_test_is(public.pw_test_as('authenticated', tester_id, waiting), '', 'the other room sees nothing');
  perform public.pw_test_is(public.pw_test_as('anon', null, waiting), 'refused', 'a signed-out visitor cannot read');
  perform public.pw_test_is(public.pw_test_as('authenticated', outsider, format(add_song, room, 'pw-t-4', 'song0000004', 'X', '')), 'refused', 'an outsider cannot add');
  perform public.pw_test_is(public.pw_test_as('authenticated', tester_id, format(add_song, room, 'pw-t-5', 'song0000004', 'X', '')), 'refused', 'the other room cannot add');
  perform public.pw_test_is(public.pw_test_as('anon', null, format(add_song, room, 'pw-t-6', 'song0000004', 'X', '')), 'refused', 'a signed-out visitor cannot add');
  select id into first_id from public.pw_shared_queue where room_id = room and video_id = 'song0000001';
  select id into second_id from public.pw_shared_queue where room_id = room and video_id = 'song0000002';
  perform public.pw_test_is(public.pw_test_as('authenticated', tester_id, format(remove_it, room, first_id)), 'refused', 'the other room cannot remove');
  perform public.pw_test_is(public.pw_test_as('authenticated', tester_id, format(remove_it, 'purplewave-testers', first_id)), 'gone', 'nor through its own room');
  perform public.pw_test_is(public.pw_test_as('authenticated', outsider, format(remove_it, room, first_id)), 'refused', 'an outsider cannot remove');
  perform public.pw_test_is(public.pw_test_as('anon', null, format(remove_it, room, first_id)), 'refused', 'a signed-out visitor cannot remove');
  perform public.pw_test_is(public.pw_test_as('authenticated', owner_id, format(remove_it, room, second_id)), 'refused', 'the partner''s song cannot be removed');
  perform public.pw_test_is(public.pw_test_as('authenticated', owner_id, format(add_song, room, 'pw-t-7', '../bad', 'X', '')), 'refused: Invalid video ID', 'a bad video ID is refused');
  if has_table_privilege('authenticated', 'public.pw_shared_queue', 'insert, update, delete, truncate')
     or has_table_privilege('anon', 'public.pw_shared_queue', 'select, insert, update, delete, truncate')
     or has_function_privilege('anon', 'public.pw_publish_room_command(text,text,double precision,boolean,text,text,bigint)', 'execute') then
    raise exception 'FAIL there is no way around the functions';
  end if;

  -- Removing, then a late repeat of the request that added it.
  perform public.pw_test_is(public.pw_test_as('authenticated', owner_id, format(remove_it, room, first_id)), 'removed', 'the owner removes their own song');
  perform public.pw_test_is(public.pw_test_as('authenticated', owner_id, format(remove_it, room, first_id)), 'gone', 'removing twice is harmless');
  perform public.pw_test_is(public.pw_test_as('authenticated', owner_id, format(add_song, room, 'pw-t-1', 'song0000001', 'One', 'Artist')), 'repeat', 'a late repeat does not bring it back');
  perform public.pw_test_is(public.pw_test_as('authenticated', owner_id, format(play_song, room, 'song0000001', first_id)), 'entry gone', 'Next cannot play a removed entry');
  perform public.pw_test_is((select command_seq from public.pw_room where id = room)::text, before_room.command_seq::text, 'the refused command changed nothing');
  if exists (select 1 from public.pw_shared_queue where ended_at is not null and room_id = room and (video_id <> '' or title <> '' or artist is not null)) then
    raise exception 'FAIL an ended entry keeps no song';
  end if;

  -- Playing: only the first of two devices takes the entry.
  perform public.pw_test_is(public.pw_test_as('authenticated', owner_id, format(play_song, room, 'song0000002', second_id)), (before_room.command_seq + 1)::text, 'Next plays the entry');
  perform public.pw_test_is(public.pw_test_as('authenticated', partner_id, format(play_song, room, 'song0000002', second_id)), 'entry gone', 'the second device does not play it again');
  perform public.pw_test_is(public.pw_test_as('authenticated', owner_id, waiting), '', 'a played song has left the queue');
  perform public.pw_test_is(public.pw_test_as('authenticated', partner_id, 'select command_seq from public.pw_publish_room_command(''purplewave-private'', ''song0000009'', 0, true, ''track'', ''pw-test'')'), (before_room.command_seq + 2)::text, 'the six-parameter call still works');
  perform public.pw_test_is(public.pw_test_as('authenticated', partner_id, format(remove_it, room, second_id)), 'gone', 'removing a song that has started does nothing');

  -- Next also works the other way round, and starting a song by hand takes it out of the queue.
  perform public.pw_test_as('authenticated', owner_id, format(add_song, room, 'pw-t-8', 'song0000005', 'Five', ''));
  perform public.pw_test_as('authenticated', owner_id, format(add_song, room, 'pw-t-9', 'song0000006', 'Six', ''));
  select id into first_id from public.pw_shared_queue where room_id = room and video_id = 'song0000005';
  perform public.pw_test_is(public.pw_test_as('authenticated', partner_id, format(play_song, room, 'song0000006', first_id)), 'entry gone', 'an entry is only good for its own song');
  perform public.pw_test_is(public.pw_test_as('authenticated', partner_id, format(play_song, room, 'song0000005', first_id)), (before_room.command_seq + 3)::text, 'the partner can use Next on the owner''s song');
  perform public.pw_test_is(public.pw_test_as('authenticated', tester_id, format(play_song, 'purplewave-testers', 'song0000006', (select id from public.pw_shared_queue where room_id = room and video_id = 'song0000006'))), 'entry gone', 'the other room cannot play it');

  -- Play, pause and seek leave the queue alone.
  select * into before_room from public.pw_room where id = room;
  perform public.pw_test_as('authenticated', owner_id, 'select command_seq from public.pw_publish_room_command(''purplewave-private'', ''song0000006'', 9, false, ''play_pause'', ''pw-test'')');
  perform public.pw_test_as('authenticated', owner_id, 'select command_seq from public.pw_publish_room_command(''purplewave-private'', ''song0000006'', 9, true, ''seek'', ''pw-test'')');
  select * into after_room from public.pw_room where id = room;
  perform public.pw_test_is((after_room.command_seq - before_room.command_seq)::text, '2', 'play, pause and seek are accepted');
  perform public.pw_test_is(after_room.queue_rev::text, before_room.queue_rev::text, 'and do not change the queue');
  perform public.pw_test_is(public.pw_test_as('authenticated', owner_id, waiting), 'song0000006', 'the song is still waiting');
  perform public.pw_test_as('authenticated', partner_id, 'select command_seq from public.pw_publish_room_command(''purplewave-private'', ''song0000006'', 0, true, ''track'', ''pw-test'')');
  perform public.pw_test_is(public.pw_test_as('authenticated', owner_id, waiting), '', 'started by hand, it leaves the queue');

  for i in 1..100 loop
    perform public.pw_test_as('authenticated', owner_id, format(add_song, room, 'pw-f-' || i, 'full' || lpad(i::text, 7, '0'), 'Full', ''));
  end loop;
  perform public.pw_test_is(public.pw_test_as('authenticated', partner_id, format(add_song, room, 'pw-f-x', 'song0000007', 'X', '')), 'full', 'the queue holds 100 songs');
end;
$$;

select 'ALL PW SHARED QUEUE TESTS PASSED' as result;

rollback;
