-- Applied to Test_purplewave (txoezowtmrhrltnkzpsw) only, on 2026-12-17, as migration
-- `enable_realtime_pw_room` (there as a plain `alter publication supabase_realtime
-- add table public.pw_room;`; its publication had no tables before). Not needed on
-- production (lilwdyxusazhmdijhxzc): checked on 2026-12-17, pw_room was already in
-- supabase_realtime. Never run the rollback there; it would stop live room updates.
-- This file is intentionally not in Supabase's active migrations directory.
--
-- Together Mode receives room commands as Realtime changes to public.pw_room, which
-- only happens when the table is in the supabase_realtime publication. This adds
-- that one table, and only if it is not already there. Room row-level security is
-- unchanged and still decides who receives each change.
--
-- The NOTICE says whether the table was added. Use the rollback file only if it was:
-- if pw_room was already published, there is nothing of this proposal's to undo.

begin;

do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    raise exception 'Publication supabase_realtime does not exist; nothing changed.';
  end if;
  if exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'pw_room'
  ) then
    raise notice 'public.pw_room is already in supabase_realtime; nothing changed.';
  else
    alter publication supabase_realtime add table public.pw_room;
    raise notice 'Added public.pw_room to supabase_realtime.';
  end if;
end;
$$;

commit;

-- Check: the tables in the publication.
select schemaname, tablename from pg_publication_tables
where pubname = 'supabase_realtime' order by schemaname, tablename;
