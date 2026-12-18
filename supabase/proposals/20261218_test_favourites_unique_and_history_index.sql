-- Test_purplewave (txoezowtmrhrltnkzpsw) only. Production (lilwdyxusazhmdijhxzc) already has both
-- objects (checked 2026-12-18), so nothing here is needed or applied there.
--
-- 1. The app saves a like with upsert(..., { onConflict: 'user_id,video_id' }). Without a unique
--    constraint on those columns Postgres rejects the upsert, so liking a song failed in Test
--    (pw_favorites had 0 rows). Checked first: no duplicate (user_id, video_id) pairs exist.
-- 2. Recommendations read each account's latest 300 history rows by played_at; this index serves
--    that query, matching production's pw_listening_history_user_played_idx.
-- No policy or grant changes: both tables keep their owner-only RLS policies.

alter table public.pw_favorites
  add constraint pw_favorites_user_id_video_id_key unique (user_id, video_id);

create index if not exists pw_listening_history_user_played_idx
  on public.pw_listening_history (user_id, played_at desc);
