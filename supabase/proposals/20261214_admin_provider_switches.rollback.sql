-- Removes everything 20261214_admin_provider_switches.sql creates, for
-- Test_purplewave after testing. Drops the admin list and switch history.

begin;

drop function if exists public.pw_set_provider_enabled(text, boolean);
drop function if exists public.pw_is_admin();
drop table if exists public.pw_provider_settings;
drop table if exists public.pw_admins;

commit;
