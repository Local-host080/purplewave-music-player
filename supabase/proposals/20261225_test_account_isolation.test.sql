-- Personal data belongs to one account: no other account, not even the Together partner, can read or change it.
-- Test_purplewave ONLY. Not a migration: it checks the policies that are already there. Run the whole file as
-- ONE script: one transaction that ends in ROLLBACK, with its helpers in pg_temp, so nothing is kept. On
-- success the only result is ALL PW ACCOUNT ISOLATION TESTS PASSED; a failing check stops it with "FAIL ...".
-- After a FAIL, run `rollback;` once before anything else.

begin;

-- Runs one statement as an account and answers its result, or 'refused' when it is not allowed.
create function pg_temp.run_as(api_role text, sub uuid, statement text) returns text language plpgsql as $$
declare
  result text;
begin
  perform set_config('role', api_role, true);
  perform set_config('request.jwt.claims', json_build_object('sub', sub, 'role', api_role)::text, true);
  begin
    execute statement into result;
  exception when insufficient_privilege then result := 'refused';
  end;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  return result;
end;
$$;

do $$
declare
  owner_id   constant uuid := '221500ab-9ba4-494b-8de0-77fbdd19d1c0'; -- purplewave-private
  partner_id constant uuid := 'c90f60e2-fd86-4f6c-93cc-d2d7ec31f8c1'; -- purplewave-private
  tester_id  constant uuid := 'd7556f6b-5b54-4fb0-a1fa-358c7d611e3f'; -- purplewave-testers
  outsider   constant uuid := 'a0000000-0000-4000-8000-0000000000ff'; -- signed in, in no room
  personal   constant text[] := array['pw_favorites', 'pw_listening_history', 'pw_personal_playback', 'pw_user_preferences', 'pw_personal_playlists'];
  other uuid;
  tbl text;
  got text;
  list_id bigint;
begin
  -- The owner has a row in every personal table, and a private playlist with a song.
  insert into public.pw_favorites (user_id, video_id, title) values (owner_id, 'pwtest00001', 'T') on conflict do nothing;
  insert into public.pw_listening_history (user_id, video_id, title) values (owner_id, 'pwtest00001', 'T');
  insert into public.pw_personal_playback (user_id, current_video_id, title) values (owner_id, 'pwtest00001', 'T') on conflict do nothing;
  insert into public.pw_user_preferences (user_id, playback_mode, share_activity) values (owner_id, 'personal', true) on conflict do nothing;
  insert into public.pw_personal_playlists (user_id, name) values (owner_id, 'pw test private') returning id into list_id;
  insert into public.pw_personal_playlist_tracks (playlist_id, video_id, title) values (list_id, 'pwtest00001', 'T');
  foreach tbl in array personal loop
    got := pg_temp.run_as('authenticated', owner_id, format('select (count(*) > 0)::text from public.%I where user_id = %L', tbl, owner_id));
    if got is distinct from 'true' then raise exception 'FAIL the owner reads their own %: got %', tbl, got; end if;
  end loop;

  -- The same writes that must be refused below are fine for the owner, so a refusal means what it says.
  foreach got in array array[
    pg_temp.run_as('authenticated', owner_id, format('insert into public.pw_favorites (user_id, video_id, title) values (%L, ''pwtest00003'', ''T'') returning ''written''', owner_id)),
    pg_temp.run_as('authenticated', owner_id, format('insert into public.pw_listening_history (user_id, video_id, title) values (%L, ''pwtest00003'', ''T'') returning ''written''', owner_id)),
    pg_temp.run_as('authenticated', owner_id, format('insert into public.pw_personal_playlists (user_id, name) values (%L, ''x'') returning ''written''', owner_id)),
    pg_temp.run_as('authenticated', owner_id, format('insert into public.pw_personal_playlist_tracks (playlist_id, video_id, title) values (%s, ''pwtest00003'', ''T'') returning ''written''', list_id))
  ] loop
    if got is distinct from 'written' then raise exception 'FAIL the owner writes their own rows: got %', got; end if;
  end loop;

  foreach other in array array[partner_id, tester_id, outsider] loop
    foreach tbl in array personal loop
      -- Rows of others are seen only where a playlist is shared with the room.
      got := pg_temp.run_as('authenticated', other, format('select count(*) from public.%I where user_id = %L %s', tbl, owner_id, case when tbl = 'pw_personal_playlists' then 'and room_id is null' else '' end));
      if got is distinct from '0' then raise exception 'FAIL % reads the owner''s %: got %', other, tbl, got; end if;
      got := pg_temp.run_as('authenticated', other, format('with d as (delete from public.%I where user_id = %L %s returning 1) select count(*) from d', tbl, owner_id, case when tbl = 'pw_personal_playlists' then 'and room_id is null' else '' end));
      if got not in ('0', 'refused') then raise exception 'FAIL % deletes the owner''s %: got %', other, tbl, got; end if;
      -- Taking a row over by writing one's own ID into it.
      got := pg_temp.run_as('authenticated', other, format('with u as (update public.%I set user_id = %L where user_id = %L %s returning 1) select count(*) from u', tbl, other, owner_id, case when tbl = 'pw_personal_playlists' then 'and room_id is null' else '' end));
      if got not in ('0', 'refused') then raise exception 'FAIL % takes over the owner''s %: got %', other, tbl, got; end if;
    end loop;

    -- Writing rows in the owner's name.
    foreach got in array array[
      pg_temp.run_as('authenticated', other, format('insert into public.pw_favorites (user_id, video_id, title) values (%L, ''pwtest00002'', ''T'') returning ''written''', owner_id)),
      pg_temp.run_as('authenticated', other, format('insert into public.pw_listening_history (user_id, video_id, title) values (%L, ''pwtest00002'', ''T'') returning ''written''', owner_id)),
      pg_temp.run_as('authenticated', other, format('insert into public.pw_personal_playlists (user_id, name) values (%L, ''x'') returning ''written''', owner_id)),
      pg_temp.run_as('authenticated', other, format('insert into public.pw_personal_playlist_tracks (playlist_id, video_id, title) values (%s, ''pwtest00002'', ''T'') returning ''written''', list_id)),
      pg_temp.run_as('authenticated', other, 'select ''written'' from public.pw_login_events limit 1'),
      pg_temp.run_as('authenticated', other, 'select ''written'' from public.pw_admins limit 1')
    ] loop
      if got is distinct from 'refused' then raise exception 'FAIL % writes in the owner''s name, or reads a closed table: got %', other, got; end if;
    end loop;
    if pg_temp.run_as('authenticated', other, format('select count(*) from public.pw_personal_playlist_tracks where playlist_id = %s', list_id)) is distinct from '0' then
      raise exception 'FAIL % reads the songs of a private playlist', other;
    end if;
  end loop;

  -- Neither the other room nor an outsider sees the room.
  foreach other in array array[tester_id, outsider] loop
    if pg_temp.run_as('authenticated', other, 'select count(*) from public.pw_room where id = ''purplewave-private''') is distinct from '0' then
      raise exception 'FAIL % reads the room', other;
    end if;
  end loop;

  -- A signed-out visitor reads nothing at all.
  for tbl in select tablename from pg_tables where schemaname = 'public' loop
    if pg_temp.run_as('anon', null, format('select count(*) from public.%I', tbl)) is distinct from 'refused' then
      raise exception 'FAIL a signed-out visitor reads %', tbl;
    end if;
  end loop;
end;
$$;

select 'ALL PW ACCOUNT ISOLATION TESTS PASSED' as result;

rollback;
