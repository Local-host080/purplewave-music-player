-- Rollback for 20261221_test_room_presence.sql (Test_purplewave only).
drop policy if exists pw_presence_room_members_listen on realtime.messages;
drop policy if exists pw_presence_room_members_track on realtime.messages;
