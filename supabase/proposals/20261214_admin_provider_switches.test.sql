-- RLS and permission tests for 20261214_admin_provider_switches.sql.
-- Test_purplewave ONLY, after the proposal has been applied there.
--
-- Run the whole file as ONE script in the SQL editor. Everything happens in a
-- single transaction that ends in ROLLBACK, so the two test users, the test
-- Admin and every switch change are thrown away. The first failing check
-- stops the script with an error starting "FAIL ...". On success the only
-- result shown is one row: ALL PW ADMIN PROVIDER TESTS PASSED, with zero
-- leftovers. (The SQL editor does not display the PASS notices.)
--
-- After a FAIL, run `rollback;` once before anything else.
--
-- If it is ever run statement by statement instead, remove the test users:
--   delete from auth.users where id in ('a0000000-0000-4000-8000-000000000001',
--                                       'a0000000-0000-4000-8000-000000000002');

begin;

-- Fixtures (as the SQL editor's postgres role) ------------------------------

insert into auth.users (id, instance_id, aud, role, email) values
  ('a0000000-0000-4000-8000-000000000001', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pw-test-admin@example.invalid'),
  ('a0000000-0000-4000-8000-000000000002', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pw-test-user@example.invalid');

insert into public.pw_admins (user_id) values ('a0000000-0000-4000-8000-000000000001');

-- Known starting state for this transaction only.
update public.pw_provider_settings set enabled = true, updated_by = null;

-- Runs stmt as the current role and requires it to fail with SQLSTATE expected.
-- Created inside this transaction, so the rollback removes it.
create function public.pw_test_expect_error(stmt text, expected text, label text)
returns void language plpgsql as $$
declare
  succeeded boolean := false;
begin
  begin
    execute stmt;
    succeeded := true;
  exception when others then
    if sqlstate <> expected then
      raise exception 'FAIL %: expected %, got % (%)', label, expected, sqlstate, sqlerrm;
    end if;
  end;
  if succeeded then
    raise exception 'FAIL %: expected error %, but it succeeded', label, expected;
  end if;
  raise notice 'PASS %', label;
end;
$$;
grant execute on function public.pw_test_expect_error(text, text, text) to anon, authenticated;

-- Catalog: RLS, grants, function hardening -----------------------------------

do $$
begin
  if not (select relrowsecurity from pg_class where oid = 'public.pw_admins'::regclass) then
    raise exception 'FAIL pw_admins has RLS enabled';
  end if;
  if not (select relrowsecurity from pg_class where oid = 'public.pw_provider_settings'::regclass) then
    raise exception 'FAIL pw_provider_settings has RLS enabled';
  end if;
  if has_table_privilege('anon', 'public.pw_admins', 'select, insert, update, delete, truncate, references, trigger')
     or has_table_privilege('authenticated', 'public.pw_admins', 'select, insert, update, delete, truncate, references, trigger') then
    raise exception 'FAIL API roles have no privileges on pw_admins';
  end if;
  if has_table_privilege('anon', 'public.pw_provider_settings', 'select, insert, update, delete, truncate, references, trigger') then
    raise exception 'FAIL anon has no privileges on pw_provider_settings';
  end if;
  if not has_table_privilege('authenticated', 'public.pw_provider_settings', 'select')
     or has_table_privilege('authenticated', 'public.pw_provider_settings', 'insert, update, delete, truncate, references, trigger') then
    raise exception 'FAIL authenticated has SELECT only on pw_provider_settings';
  end if;
  if has_function_privilege('anon', 'public.pw_is_admin()', 'execute')
     or has_function_privilege('anon', 'public.pw_set_provider_enabled(text, boolean)', 'execute') then
    raise exception 'FAIL anon cannot execute the admin functions';
  end if;
  if exists (
    select 1 from pg_proc
     where oid in ('public.pw_is_admin()'::regprocedure, 'public.pw_set_provider_enabled(text, boolean)'::regprocedure)
       and not (prosecdef and exists (select 1 from unnest(proconfig) c where c like 'search_path=pg\_catalog%'))
  ) then
    raise exception 'FAIL admin functions are SECURITY DEFINER with a pinned search_path';
  end if;
  if (select count(*) from public.pw_provider_settings) <> 3 then
    raise exception 'FAIL exactly three provider rows exist';
  end if;
  raise notice 'PASS catalog: RLS, grants and function hardening';
end $$;

-- Unauthenticated (anon) -----------------------------------------------------

set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);

select public.pw_test_expect_error($q$select * from public.pw_provider_settings$q$, '42501', 'anon cannot read provider settings');
select public.pw_test_expect_error($q$select * from public.pw_admins$q$, '42501', 'anon cannot read the admin list');
select public.pw_test_expect_error($q$select public.pw_is_admin()$q$, '42501', 'anon cannot call pw_is_admin');
select public.pw_test_expect_error($q$select public.pw_set_provider_enabled('youtube', false)$q$, '42501', 'anon cannot change a switch');
select public.pw_test_expect_error($q$update public.pw_provider_settings set enabled = false$q$, '42501', 'anon cannot update settings directly');
select public.pw_test_expect_error($q$insert into public.pw_admins (user_id) values ('a0000000-0000-4000-8000-000000000002')$q$, '42501', 'anon cannot add an Admin');

reset role;

-- Signed in, but with no user ID in the token --------------------------------

set local role authenticated;
select set_config('request.jwt.claims', '{"role":"authenticated"}', true);

select public.pw_test_expect_error($q$select public.pw_set_provider_enabled('youtube', false)$q$, '42501', 'a token with no user ID cannot change a switch');

reset role;

-- Ordinary signed-in user ----------------------------------------------------

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000002","role":"authenticated"}', true);

do $$
begin
  if (select count(*) from public.pw_provider_settings) <> 3 then
    raise exception 'FAIL user can read all three switches';
  end if;
  if public.pw_is_admin() then
    raise exception 'FAIL ordinary user is not an Admin';
  end if;
  raise notice 'PASS user reads the switches and is not an Admin';
end $$;

select public.pw_test_expect_error($q$select public.pw_set_provider_enabled('youtube', false)$q$, '42501', 'user cannot change a switch through the function');
select public.pw_test_expect_error($q$select public.pw_set_provider_enabled('spotify', false)$q$, '42501', 'user gets "not authorized", not "unknown provider", for a bad name');
select public.pw_test_expect_error($q$update public.pw_provider_settings set enabled = false$q$, '42501', 'user cannot update settings directly');
select public.pw_test_expect_error($q$insert into public.pw_provider_settings (provider_id) values ('youtube')$q$, '42501', 'user cannot insert a setting');
select public.pw_test_expect_error($q$delete from public.pw_provider_settings$q$, '42501', 'user cannot delete settings');
select public.pw_test_expect_error($q$select * from public.pw_admins$q$, '42501', 'user cannot read the admin list');
select public.pw_test_expect_error($q$insert into public.pw_admins (user_id) values ('a0000000-0000-4000-8000-000000000002')$q$, '42501', 'user cannot promote themselves');

reset role;

do $$
begin
  if exists (select 1 from public.pw_provider_settings where not enabled or updated_by is not null) then
    raise exception 'FAIL refused changes left every switch untouched';
  end if;
  if exists (select 1 from public.pw_admins where user_id = 'a0000000-0000-4000-8000-000000000002') then
    raise exception 'FAIL ordinary user was not added to pw_admins';
  end if;
  raise notice 'PASS refused changes left the switches and admin list untouched';
end $$;

-- Admin ----------------------------------------------------------------------

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated"}', true);

do $$
declare
  changed public.pw_provider_settings;
begin
  if not public.pw_is_admin() then
    raise exception 'FAIL Admin is recognised by pw_is_admin';
  end if;
  changed := public.pw_set_provider_enabled('gaana', false);
  if changed.enabled is distinct from false
     or changed.updated_by is distinct from 'a0000000-0000-4000-8000-000000000001'::uuid then
    raise exception 'FAIL Admin switches Gaana off and is recorded as the changer';
  end if;
  -- Switching off everything, including the last provider, is allowed.
  perform public.pw_set_provider_enabled('jiosaavn', false);
  perform public.pw_set_provider_enabled('youtube', false);
  if exists (select 1 from public.pw_provider_settings where enabled) then
    raise exception 'FAIL Admin can switch every provider off';
  end if;
  perform public.pw_set_provider_enabled('youtube', true);
  raise notice 'PASS Admin changes switches, including the last working provider';
end $$;

select public.pw_test_expect_error($q$select public.pw_set_provider_enabled('spotify', false)$q$, '22023', 'Admin: unknown provider is rejected');
select public.pw_test_expect_error($q$select public.pw_set_provider_enabled('YouTube', false)$q$, '22023', 'Admin: provider names are case-sensitive');
select public.pw_test_expect_error($q$select public.pw_set_provider_enabled('', false)$q$, '22023', 'Admin: empty provider is rejected');
select public.pw_test_expect_error($q$select public.pw_set_provider_enabled(null, false)$q$, '22023', 'Admin: null provider is rejected');
select public.pw_test_expect_error($q$select public.pw_set_provider_enabled('youtube', null)$q$, '22023', 'Admin: null enabled is rejected');
select public.pw_test_expect_error($q$update public.pw_provider_settings set enabled = false$q$, '42501', 'Admin cannot bypass the function with a direct update');
select public.pw_test_expect_error($q$insert into public.pw_admins (user_id) values ('a0000000-0000-4000-8000-000000000002')$q$, '42501', 'Admin cannot add other Admins through the API');

reset role;

-- Every user sees the Admin's switches --------------------------------------

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a0000000-0000-4000-8000-000000000002","role":"authenticated"}', true);

do $$
begin
  if (select string_agg(provider_id || '=' || enabled, ',' order by provider_id) from public.pw_provider_settings)
     <> 'gaana=false,jiosaavn=false,youtube=true' then
    raise exception 'FAIL user sees the Admin''s switches, and invalid calls changed nothing';
  end if;
  raise notice 'PASS user sees the Admin''s switches; invalid calls changed nothing';
end $$;

reset role;

rollback;

-- Runs only if every check above passed (an error stops the script before
-- here). Also proves the rollback removed every test object.
select
  'ALL PW ADMIN PROVIDER TESTS PASSED' as result,
  (select count(*) from auth.users where id in ('a0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000002')) as leftover_test_users,
  (select count(*) from public.pw_admins where user_id in ('a0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000002')) as leftover_test_admins,
  to_regprocedure('public.pw_test_expect_error(text, text, text)') is not null as leftover_test_function,
  (select string_agg(provider_id || '=' || enabled, ',' order by provider_id) from public.pw_provider_settings) as switches_after;
