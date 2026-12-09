-- Proposed only. Review against the live schema and workload before applying.
-- This file is intentionally not in Supabase's active migrations directory.

create index if not exists pw_personal_playlists_user_id_idx
  on public.pw_personal_playlists (user_id);

create index if not exists pw_playlist_added_by_idx
  on public.pw_playlist (added_by);

create index if not exists pw_shared_favorites_added_by_idx
  on public.pw_shared_favorites (added_by);

create index if not exists pw_shared_queue_added_by_idx
  on public.pw_shared_queue (added_by);
