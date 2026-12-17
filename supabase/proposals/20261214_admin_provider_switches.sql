-- Applied to Test_purplewave (txoezowtmrhrltnkzpsw), and to production
-- (lilwdyxusazhmdijhxzc) on 2026-12-17 with the owner's approval, as migration
-- `admin_provider_switches`. pw_admins is empty on production until the owner adds one.
-- This file is intentionally not in Supabase's active migrations directory.
--
-- Admin allowlist plus provider switches (JioSaavn, Gaana, YouTube) that an
-- Admin sets for everyone.
--   * pw_admins: nobody can read or write it through the API. Admins are
--     added only by the owner in the SQL editor.
--   * pw_is_admin(): answers "is the caller an Admin?" for the caller only.
--   * pw_provider_settings: signed-in users can read; nobody writes directly.
--   * pw_set_provider_enabled(): the only write path; checks pw_is_admin().
-- Switching off the last working provider is allowed by design; the app warns.

begin;

-- Admin allowlist ------------------------------------------------------------

create table public.pw_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.pw_admins enable row level security;
-- No policies on purpose: with RLS on and no grants, API roles see nothing.
revoke all on table public.pw_admins from public, anon, authenticated;

create function public.pw_is_admin()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public
as $$
  select exists (
    select 1 from public.pw_admins where user_id = (select auth.uid())
  );
$$;

revoke all on function public.pw_is_admin() from public, anon;
grant execute on function public.pw_is_admin() to authenticated;

-- Global provider switches ---------------------------------------------------

create table public.pw_provider_settings (
  provider_id text primary key check (provider_id in ('jiosaavn', 'gaana', 'youtube')),
  enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null
);

-- All on, so applying this changes nothing for listeners.
insert into public.pw_provider_settings (provider_id, enabled)
values ('jiosaavn', true), ('gaana', true), ('youtube', true);

alter table public.pw_provider_settings enable row level security;
revoke all on table public.pw_provider_settings from public, anon, authenticated;
grant select on table public.pw_provider_settings to authenticated;

create policy pw_provider_settings_read
  on public.pw_provider_settings
  for select
  to authenticated
  using (true);

-- The only write path. Authorization is checked before input so callers who
-- are not Admins learn nothing about valid provider names.
create function public.pw_set_provider_enabled(p_provider text, p_enabled boolean)
returns public.pw_provider_settings
language plpgsql
volatile
security definer
set search_path = pg_catalog, public
as $$
declare
  result public.pw_provider_settings;
begin
  if (select auth.uid()) is null or not public.pw_is_admin() then
    raise exception 'Only an Admin can change provider settings.'
      using errcode = '42501';
  end if;

  if p_provider is null or p_provider not in ('jiosaavn', 'gaana', 'youtube') then
    raise exception 'Unknown provider.' using errcode = '22023';
  end if;

  if p_enabled is null then
    raise exception 'enabled must be true or false.' using errcode = '22023';
  end if;

  update public.pw_provider_settings
     set enabled = p_enabled,
         updated_at = now(),
         updated_by = (select auth.uid())
   where provider_id = p_provider
  returning * into result;

  if not found then
    raise exception 'Provider setting is missing.' using errcode = 'P0002';
  end if;

  return result;
end;
$$;

revoke all on function public.pw_set_provider_enabled(text, boolean) from public, anon;
grant execute on function public.pw_set_provider_enabled(text, boolean) to authenticated;

commit;

-- Shown by the SQL editor as confirmation: three rows, all enabled.
select provider_id, enabled from public.pw_provider_settings order by provider_id;

-- To make someone an Admin, the owner runs this in the SQL editor (not part
-- of this proposal; use the user's auth ID, never an email from the client):
--   insert into public.pw_admins (user_id) values ('<auth-user-uuid>');
