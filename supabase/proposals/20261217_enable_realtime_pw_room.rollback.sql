-- Reverses 20261217_enable_realtime_pw_room.sql: removes public.pw_room, and only
-- that table, from the supabase_realtime publication. Other published tables and
-- the publication itself are left alone.
-- Use it only where the proposal reported "Added public.pw_room" (as on
-- Test_purplewave). Afterwards Together Mode gets no live room updates.

begin;

do $$
begin
  if exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'pw_room'
  ) then
    alter publication supabase_realtime drop table public.pw_room;
    raise notice 'Removed public.pw_room from supabase_realtime.';
  else
    raise notice 'public.pw_room is not in supabase_realtime; nothing changed.';
  end if;
end;
$$;

commit;
