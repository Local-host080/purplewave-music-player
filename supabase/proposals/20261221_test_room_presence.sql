-- Applied to Test_purplewave (txoezowtmrhrltnkzpsw) only, as migration
-- `room_presence_private_channel`, with the owner's approval. Never run on production as is.
--
-- Together Mode presence on a private Realtime channel per room, topic 'pw-presence:<room id>'.
-- Only members of that room may track their presence there or see who is present. Membership is
-- not listed again here: a caller passes only if they can read the matching pw_room row, so the
-- existing pw_room SELECT policy stays the one place that says who belongs to which room.
-- Realtime stores no messages; these policies only gate joining and presence.
-- Rollback: 20261221_test_room_presence.rollback.sql

create policy pw_presence_room_members_listen on realtime.messages
  for select to authenticated
  using (
    realtime.messages.extension = 'presence'
    and exists (select 1 from public.pw_room r where 'pw-presence:' || r.id = (select realtime.topic()))
  );

create policy pw_presence_room_members_track on realtime.messages
  for insert to authenticated
  with check (
    realtime.messages.extension = 'presence'
    and exists (select 1 from public.pw_room r where 'pw-presence:' || r.id = (select realtime.topic()))
  );
