-- Authorization tests for the Together room row and pw_publish_room_command (Phase 6). No migration goes
-- with this file: it checks what is already there. Test_purplewave ONLY.
--
-- Run the whole file as ONE script. Everything happens in one transaction that ends in ROLLBACK, so the
-- commands published here never reach the room and nothing is left behind. The first failing check stops
-- the script with an error starting "FAIL ...". On success the only result is one row:
-- ALL PW ROOM COMMAND TESTS PASSED. After a FAIL, run `rollback;` once before anything else.

begin;

-- Runs as `who` (role + JWT subject): how many rows of `room` can it read, and is its command accepted?
create function public.pw_test_room_access(api_role text, sub uuid, room text, command_type text, may_read boolean, may_publish boolean, label text)
returns void language plpgsql as $$
declare
  seen int := 0;
  published boolean := true;
begin
  perform set_config('role', api_role, true);
  perform set_config('request.jwt.claims', json_build_object('sub', sub, 'role', api_role)::text, true);
  begin
    select count(*) into seen from public.pw_room r where r.id = room;
  exception when insufficient_privilege then seen := 0;
  end;
  begin
    perform public.pw_publish_room_command(room, 'JGwWNGJdvx8', 1, true, command_type, 'pw-test-command');
  exception when others then published := false;
  end;
  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', '', true);
  if (seen > 0) <> may_read then raise exception 'FAIL %: read expected %, saw % rows', label, may_read, seen; end if;
  if published <> may_publish then raise exception 'FAIL %: publish expected %, got %', label, may_publish, published; end if;
end;
$$;
grant execute on function public.pw_test_room_access(text, uuid, text, text, boolean, boolean, text) to anon, authenticated;

do $$
declare
  owner_id   constant uuid := '221500ab-9ba4-494b-8de0-77fbdd19d1c0'; -- purplewave-private
  partner_id constant uuid := 'c90f60e2-fd86-4f6c-93cc-d2d7ec31f8c1'; -- purplewave-private
  tester_id  constant uuid := 'd7556f6b-5b54-4fb0-a1fa-358c7d611e3f'; -- purplewave-testers
  outsider   constant uuid := 'a0000000-0000-4000-8000-0000000000ff'; -- signed in, in no room
  before_seq bigint;
  after_row  public.pw_room;
begin
  if not (select relrowsecurity from pg_class where oid = 'public.pw_room'::regclass) then
    raise exception 'FAIL pw_room has RLS enabled';
  end if;

  select command_seq into before_seq from public.pw_room where id = 'purplewave-private';
  perform public.pw_test_room_access('authenticated', owner_id, 'purplewave-private', 'track', true, true, 'the owner reads and publishes');
  perform public.pw_test_room_access('authenticated', partner_id, 'purplewave-private', 'seek', true, true, 'the partner reads and publishes');
  select * into after_row from public.pw_room where id = 'purplewave-private';
  if after_row.command_seq <> before_seq + 2 then raise exception 'FAIL each command takes the next sequence number'; end if;
  if after_row.command_by <> partner_id then raise exception 'FAIL the command records who sent it'; end if;

  perform public.pw_test_room_access('authenticated', outsider, 'purplewave-private', 'track', false, false, 'a signed-in outsider is refused');
  perform public.pw_test_room_access('authenticated', tester_id, 'purplewave-private', 'track', false, false, 'a member of the other room is refused');
  perform public.pw_test_room_access('authenticated', owner_id, 'purplewave-testers', 'track', false, false, 'the owner is refused the other room');
  perform public.pw_test_room_access('anon', null, 'purplewave-private', 'track', false, false, 'a signed-out visitor is refused');
  perform public.pw_test_room_access('authenticated', owner_id, 'purplewave-private', 'delete_everything', true, false, 'an unknown command is refused');
  perform public.pw_test_room_access('authenticated', owner_id, 'purplewave-private', null, true, false, 'a missing command is refused');

  -- The function is the only way to write the room, for members too.
  if has_table_privilege('authenticated', 'public.pw_room', 'insert, update, delete, truncate')
     or has_table_privilege('anon', 'public.pw_room', 'select, insert, update, delete, truncate') then
    raise exception 'FAIL pw_room has no direct write access';
  end if;
  if (select command_seq from public.pw_room where id = 'purplewave-private') <> before_seq + 2 then
    raise exception 'FAIL refused commands change nothing';
  end if;
end;
$$;

select 'ALL PW ROOM COMMAND TESTS PASSED' as result;

rollback;
