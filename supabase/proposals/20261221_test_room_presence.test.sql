-- Authorization tests for 20261221_test_room_presence.sql (migration `room_presence_private_channel`).
-- Test_purplewave ONLY, after that migration has been applied there.
--
-- Run the whole file as ONE script. Everything happens in one transaction that ends in ROLLBACK: the
-- probe messages and the helper function are thrown away and nothing is left behind. The first
-- failing check stops the script with an error starting "FAIL ...". On success the only result is one
-- row: ALL PW ROOM PRESENCE TESTS PASSED. After a FAIL, run `rollback;` once before anything else.
--
-- It checks what Realtime checks when a client joins a private channel: with the caller's role, JWT
-- claims and the channel topic set, can it read presence messages on realtime.messages (listen to who
-- is present) and insert one (track its own presence)? Membership comes from the pw_room read policy.

begin;

-- One probe message per room topic and extension, written as the script's own role, so a read check
-- has something to see when the policies allow it.
insert into realtime.messages (topic, extension, payload, event, private) values
  ('pw-presence:purplewave-private', 'presence', '{}', 'pw-test-probe', true),
  ('pw-presence:purplewave-private', 'broadcast', '{}', 'pw-test-probe', true),
  ('pw-presence:purplewave-testers', 'presence', '{}', 'pw-test-probe', true),
  ('pw-presence:no-such-room', 'presence', '{}', 'pw-test-probe', true),
  ('purplewave-private', 'presence', '{}', 'pw-test-probe', true);

-- Requires that `who` (role + JWT subject) on `topic` can or cannot listen to and track `ext` there.
create function public.pw_test_presence_access(api_role text, sub uuid, topic text, ext text, may_listen boolean, may_track boolean, label text)
returns void language plpgsql as $$
declare
  seen int;
  tracked boolean := true;
begin
  perform set_config('role', api_role, true);
  perform set_config('request.jwt.claims', json_build_object('sub', sub, 'role', api_role)::text, true);
  perform set_config('realtime.topic', topic, true);
  select count(*) into seen from realtime.messages m where m.topic = pw_test_presence_access.topic and m.extension = ext;
  begin
    insert into realtime.messages (topic, extension, payload, event, private) values (topic, ext, '{}', 'pw-test-track', true);
  exception when insufficient_privilege then tracked := false;
  end;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  perform set_config('realtime.topic', '', true);
  if (seen > 0) <> may_listen then raise exception 'FAIL %: listen expected %, saw % rows', label, may_listen, seen; end if;
  if tracked <> may_track then raise exception 'FAIL %: track expected %, got %', label, may_track, tracked; end if;
  raise notice 'PASS %', label;
end;
$$;
grant execute on function public.pw_test_presence_access(text, uuid, text, text, boolean, boolean, text) to anon, authenticated;

do $$
declare
  owner_id   constant uuid := '221500ab-9ba4-494b-8de0-77fbdd19d1c0'; -- purplewave-private
  partner_id constant uuid := 'c90f60e2-fd86-4f6c-93cc-d2d7ec31f8c1'; -- purplewave-private
  tester_id  constant uuid := 'd7556f6b-5b54-4fb0-a1fa-358c7d611e3f'; -- purplewave-testers
  tester2_id constant uuid := '98f1aa6d-ff4e-40c0-871d-a602233029df'; -- purplewave-testers
  outsider   constant uuid := 'a0000000-0000-4000-8000-0000000000ff'; -- signed in, in no room
  private_topic constant text := 'pw-presence:purplewave-private';
begin
  -- Catalog: RLS is on, and the two presence policies are the only ones on realtime.messages.
  if not (select relrowsecurity from pg_class where oid = 'realtime.messages'::regclass) then
    raise exception 'FAIL realtime.messages has RLS enabled';
  end if;
  if (select array_agg(policyname::text order by policyname) from pg_policies where schemaname = 'realtime' and tablename = 'messages')
     is distinct from array['pw_presence_room_members_listen', 'pw_presence_room_members_track'] then
    raise exception 'FAIL realtime.messages has exactly the two room presence policies';
  end if;
  if exists (select 1 from pg_policies where schemaname = 'realtime' and tablename = 'messages' and roles <> '{authenticated}') then
    raise exception 'FAIL the presence policies apply to authenticated only';
  end if;

  -- Members of the private room may listen and track on its channel.
  perform public.pw_test_presence_access('authenticated', owner_id, private_topic, 'presence', true, true, 'owner joins the private room presence');
  perform public.pw_test_presence_access('authenticated', partner_id, private_topic, 'presence', true, true, 'partner joins the private room presence');

  -- Anyone else may neither see who is present nor appear there.
  perform public.pw_test_presence_access('authenticated', tester_id, private_topic, 'presence', false, false, 'a member of the other room is refused');
  perform public.pw_test_presence_access('authenticated', outsider, private_topic, 'presence', false, false, 'a signed-in outsider is refused');
  perform public.pw_test_presence_access('anon', null, private_topic, 'presence', false, false, 'a signed-out visitor is refused');

  -- Each room is its own: the testers' room is open to its pair only.
  perform public.pw_test_presence_access('authenticated', tester2_id, 'pw-presence:purplewave-testers', 'presence', true, true, 'a tester joins the testers room presence');
  perform public.pw_test_presence_access('authenticated', owner_id, 'pw-presence:purplewave-testers', 'presence', false, false, 'the owner is refused the testers room presence');

  -- Only presence, only on a room's presence topic.
  perform public.pw_test_presence_access('authenticated', owner_id, private_topic, 'broadcast', false, false, 'members get no broadcast on the presence channel');
  perform public.pw_test_presence_access('authenticated', owner_id, 'pw-presence:no-such-room', 'presence', false, false, 'a topic with no room is refused');
  perform public.pw_test_presence_access('authenticated', owner_id, 'purplewave-private', 'presence', false, false, 'the bare room id is not a presence topic');
end;
$$;

select 'ALL PW ROOM PRESENCE TESTS PASSED' as result;

rollback;
