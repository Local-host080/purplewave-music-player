-- Permission tests for playlists, Liked Songs and Recently Played as they stand on Test_purplewave
-- (20261221_test_shared_playlists.sql, _rename.sql and _delete.sql, plus the owner-only personal tables).
-- Test_purplewave ONLY. No schema change.
--
-- Run the whole file as ONE script. Everything happens in one transaction that ends in ROLLBACK: the
-- fixture playlists, songs, likes and history rows and the helper functions are thrown away, and no
-- real row is read into the checks or changed. The first failing check stops the script with an error
-- starting "FAIL ...". On success the only result is one row: ALL PW LIBRARY PERMISSION TESTS PASSED.
-- After a FAIL, run `rollback;` once before anything else.

begin;

-- Acts as `api_role` with JWT subject `sub` for the rest of the transaction, or as the script's own
-- role again with 'none'.
create function public.pw_test_act_as(api_role text, sub uuid default null) returns void language plpgsql as $$
begin
  perform set_config('role', api_role, true);
  perform set_config('request.jwt.claims', case when api_role = 'none' then '' else json_build_object('sub', sub, 'role', api_role)::text end, true);
end $$;

-- Rows `stmt` touches, as the current role. Fails the check on any error.
create function public.pw_test_rows(stmt text, label text) returns int language plpgsql as $$
declare n int;
begin
  execute stmt;
  get diagnostics n = row_count;
  return n;
exception when others then
  raise exception 'FAIL %: expected it to run, got % (%)', label, sqlstate, sqlerrm;
end $$;

-- Requires `stmt` to fail with SQLSTATE `expected` (42501: refused by RLS; P0001: refused by the guard trigger).
create function public.pw_test_refused(stmt text, expected text, label text) returns void language plpgsql as $$
begin
  begin
    execute stmt;
  exception when others then
    if sqlstate <> expected then raise exception 'FAIL %: expected %, got % (%)', label, expected, sqlstate, sqlerrm; end if;
    raise notice 'PASS %', label;
    return;
  end;
  raise exception 'FAIL %: expected error %, but it succeeded', label, expected;
end $$;

create function public.pw_test_expect(actual int, expected int, label text) returns void language plpgsql as $$
begin
  if actual is distinct from expected then raise exception 'FAIL %: expected %, got %', label, expected, actual; end if;
  raise notice 'PASS %', label;
end $$;

grant execute on function public.pw_test_act_as(text, uuid), public.pw_test_rows(text, text),
  public.pw_test_refused(text, text, text), public.pw_test_expect(int, int, text) to anon, authenticated;

do $$
declare
  owner_id   constant uuid := '221500ab-9ba4-494b-8de0-77fbdd19d1c0'; -- purplewave-private
  partner_id constant uuid := 'c90f60e2-fd86-4f6c-93cc-d2d7ec31f8c1'; -- purplewave-private
  tester_id  constant uuid := 'd7556f6b-5b54-4fb0-a1fa-358c7d611e3f'; -- purplewave-testers
  outsider   constant uuid := 'a0000000-0000-4000-8000-0000000000ff'; -- signed in, in no room
  private_pl bigint; shared_pl bigint; shared2_pl bigint; testers_pl bigint;
  -- Every check counts only these fixture rows, never a real one.
  mine text;
begin
  -- Fixtures, as the script's own role.
  insert into public.pw_personal_playlists (user_id, name, room_id) values (owner_id, 'pw-test private', null) returning id into private_pl;
  insert into public.pw_personal_playlists (user_id, name, room_id) values (owner_id, 'pw-test shared', 'purplewave-private') returning id into shared_pl;
  insert into public.pw_personal_playlists (user_id, name, room_id) values (owner_id, 'pw-test shared 2', 'purplewave-private') returning id into shared2_pl;
  insert into public.pw_personal_playlists (user_id, name, room_id) values (tester_id, 'pw-test testers', 'purplewave-testers') returning id into testers_pl;
  insert into public.pw_personal_playlist_tracks (playlist_id, video_id, title) values
    (private_pl, 'pwtest00001', 'pw-test song'), (shared_pl, 'pwtest00001', 'pw-test song'), (shared_pl, 'pwtest00002', 'pw-test song 2'),
    (testers_pl, 'pwtest00001', 'pw-test song');
  insert into public.pw_favorites (user_id, video_id, title) values (owner_id, 'pwtest00001', 'pw-test song');
  insert into public.pw_listening_history (user_id, video_id, title) values (owner_id, 'pwtest00001', 'pw-test song');
  mine := format('(%s, %s, %s, %s)', private_pl, shared_pl, shared2_pl, testers_pl);

  -- Owner: sees their own private and shared playlists, not the testers' room.
  perform public.pw_test_act_as('authenticated', owner_id);
  perform public.pw_test_expect(public.pw_test_rows('select 1 from public.pw_personal_playlists where id in ' || mine, 'owner lists'), 3, 'owner sees own private and shared playlists only');
  perform public.pw_test_rows(format('update public.pw_personal_playlists set name = %L where id = %s', 'pw-test renamed', private_pl), 'owner renames');
  perform public.pw_test_refused(format('update public.pw_personal_playlists set room_id = %L where id = %s', 'purplewave-testers', private_pl), '42501', 'owner cannot share into another room');
  perform public.pw_test_refused(format('insert into public.pw_personal_playlists (user_id, name) values (%L, %L)', partner_id, 'pw-test forged'), '42501', 'owner cannot create a playlist for the partner');

  -- Partner: sees and edits the shared playlist, never the owner's private one.
  perform public.pw_test_act_as('authenticated', partner_id);
  perform public.pw_test_expect(public.pw_test_rows('select 1 from public.pw_personal_playlists where id in ' || mine, 'partner lists'), 2, 'partner sees the two shared playlists only');
  perform public.pw_test_expect(public.pw_test_rows(format('select 1 from public.pw_personal_playlist_tracks where playlist_id = %s', private_pl), 'partner private songs'), 0, 'partner sees none of the private playlist''s songs');
  perform public.pw_test_expect(public.pw_test_rows(format('select 1 from public.pw_personal_playlist_tracks where playlist_id = %s', shared_pl), 'partner shared songs'), 2, 'partner sees the shared playlist''s songs');
  perform public.pw_test_expect(public.pw_test_rows(format('update public.pw_personal_playlists set name = %L where id = %s', 'pw-test partner renamed', shared_pl), 'partner renames shared'), 1, 'partner renames the shared playlist');
  perform public.pw_test_expect(public.pw_test_rows(format('insert into public.pw_personal_playlist_tracks (playlist_id, video_id, title) values (%s, %L, %L)', shared_pl, 'pwtest00003', 'pw-test song 3'), 'partner adds'), 1, 'partner adds a song to the shared playlist');
  perform public.pw_test_expect(public.pw_test_rows(format('delete from public.pw_personal_playlist_tracks where playlist_id = %s and video_id = %L', shared_pl, 'pwtest00002'), 'partner removes'), 1, 'partner removes a song the owner added');
  perform public.pw_test_refused(format('update public.pw_personal_playlists set room_id = null where id = %s', shared_pl), 'P0001', 'partner cannot stop sharing the owner''s playlist');
  perform public.pw_test_refused(format('update public.pw_personal_playlists set user_id = %L where id = %s', partner_id, shared_pl), 'P0001', 'partner cannot take over the owner''s playlist');
  perform public.pw_test_refused(format('insert into public.pw_personal_playlist_tracks (playlist_id, video_id, title) values (%s, %L, %L)', private_pl, 'pwtest00004', 'x'), '42501', 'partner cannot add to the private playlist');
  -- Changes to a playlist the caller cannot see touch no rows and raise no error.
  perform public.pw_test_expect(public.pw_test_rows(format('update public.pw_personal_playlists set name = %L where id = %s', 'x', private_pl), 'partner renames private'), 0, 'partner renaming the private playlist changes nothing, silently');
  perform public.pw_test_expect(public.pw_test_rows(format('delete from public.pw_personal_playlists where id = %s', private_pl), 'partner deletes private'), 0, 'partner deleting the private playlist changes nothing, silently');
  perform public.pw_test_expect(public.pw_test_rows(format('delete from public.pw_personal_playlist_tracks where playlist_id = %s', private_pl), 'partner removes private'), 0, 'partner removing private songs changes nothing, silently');
  perform public.pw_test_expect(public.pw_test_rows(format('delete from public.pw_personal_playlists where id = %s', shared2_pl), 'partner deletes shared'), 1, 'partner deletes a shared playlist');

  -- Liked Songs and Recently Played: the owner's rows are invisible and untouchable for the partner.
  perform public.pw_test_expect(public.pw_test_rows(format('select 1 from public.pw_favorites where user_id = %L', owner_id), 'partner likes'), 0, 'partner sees none of the owner''s liked songs');
  perform public.pw_test_expect(public.pw_test_rows(format('select 1 from public.pw_listening_history where user_id = %L', owner_id), 'partner history'), 0, 'partner sees none of the owner''s history');
  perform public.pw_test_refused(format('insert into public.pw_favorites (user_id, video_id, title) values (%L, %L, %L)', owner_id, 'pwtest00009', 'x'), '42501', 'partner cannot like a song for the owner');
  perform public.pw_test_refused(format('insert into public.pw_listening_history (user_id, video_id, title) values (%L, %L, %L)', owner_id, 'pwtest00009', 'x'), '42501', 'partner cannot add to the owner''s history');
  perform public.pw_test_expect(public.pw_test_rows(format('delete from public.pw_favorites where user_id = %L', owner_id), 'partner unlikes'), 0, 'partner cannot remove the owner''s liked songs');

  -- A member of the other room and a signed-in outsider see and change none of it.
  perform public.pw_test_act_as('authenticated', tester_id);
  perform public.pw_test_expect(public.pw_test_rows('select 1 from public.pw_personal_playlists where id in ' || mine, 'tester lists'), 1, 'tester sees only the testers'' room playlist');
  perform public.pw_test_expect(public.pw_test_rows(format('delete from public.pw_personal_playlists where id = %s', shared_pl), 'tester deletes'), 0, 'tester cannot delete the private room''s playlist');
  perform public.pw_test_refused(format('insert into public.pw_personal_playlist_tracks (playlist_id, video_id, title) values (%s, %L, %L)', shared_pl, 'pwtest00005', 'x'), '42501', 'tester cannot add to the private room''s playlist');
  perform public.pw_test_act_as('authenticated', outsider);
  perform public.pw_test_expect(public.pw_test_rows('select 1 from public.pw_personal_playlists where id in ' || mine, 'outsider lists'), 0, 'outsider sees no playlists');
  perform public.pw_test_expect(public.pw_test_rows('select 1 from public.pw_personal_playlist_tracks where playlist_id in ' || mine, 'outsider songs'), 0, 'outsider sees no playlist songs');
  perform public.pw_test_refused(format('insert into public.pw_personal_playlists (user_id, name, room_id) values (%L, %L, %L)', outsider, 'x', 'purplewave-private'), '42501', 'outsider cannot share into a room');

  -- Owner again: the partner's changes are there, and the owner can stop sharing their own playlist.
  perform public.pw_test_act_as('authenticated', owner_id);
  perform public.pw_test_expect(public.pw_test_rows(format('select 1 from public.pw_personal_playlists where id = %s and name = %L', shared_pl, 'pw-test partner renamed'), 'owner sees rename'), 1, 'owner sees the partner''s rename');
  perform public.pw_test_expect(public.pw_test_rows(format('select 1 from public.pw_personal_playlist_tracks where playlist_id = %s', shared_pl), 'owner sees songs'), 2, 'owner sees the partner''s added and removed songs');
  perform public.pw_test_expect(public.pw_test_rows(format('select 1 from public.pw_personal_playlists where id = %s', shared2_pl), 'owner sees delete'), 0, 'owner sees the partner''s delete');
  perform public.pw_test_expect(public.pw_test_rows(format('update public.pw_personal_playlists set room_id = null where id = %s', shared_pl), 'owner unshares'), 1, 'owner stops sharing their own playlist');
  perform public.pw_test_act_as('authenticated', partner_id);
  perform public.pw_test_expect(public.pw_test_rows(format('select 1 from public.pw_personal_playlists where id = %s', shared_pl), 'partner after unshare'), 0, 'partner no longer sees it once unshared');

  -- Signed out: nothing.
  perform public.pw_test_act_as('none');
  perform public.pw_test_act_as('anon');
  begin
    perform public.pw_test_expect(public.pw_test_rows('select 1 from public.pw_personal_playlists where id in ' || mine, 'anon lists'), 0, 'a signed-out visitor sees no playlists');
  exception when others then
    if sqlerrm not like 'FAIL anon lists: expected it to run, got 42501%' then raise; end if;
    raise notice 'PASS a signed-out visitor has no access to playlists';
  end;
  perform public.pw_test_act_as('none');
end;
$$;

select 'ALL PW LIBRARY PERMISSION TESTS PASSED' as result;

rollback;
