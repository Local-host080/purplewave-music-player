-- Rollback for 20261218_test_favourites_unique_and_history_index.sql (Test_purplewave only).
alter table public.pw_favorites drop constraint if exists pw_favorites_user_id_video_id_key;
drop index if exists public.pw_listening_history_user_played_idx;
