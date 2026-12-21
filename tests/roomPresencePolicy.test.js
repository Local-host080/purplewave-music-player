import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// The Test-only Realtime Presence policy, its rollback and its database test, checked as files so a
// change that loosens who may join a room's presence channel fails here. The database test itself
// (20261221_test_room_presence.test.sql) runs against Test_purplewave.
const read = name => readFileSync(new URL(`../supabase/proposals/${name}`, import.meta.url), 'utf8');
const code = sql => sql.replace(/--.*$/gm, '').replace(/\s+/g, ' ').trim().toLowerCase();
const migration = code(read('20261221_test_room_presence.sql'));
const rollback = code(read('20261221_test_room_presence.rollback.sql'));
const dbTest = code(read('20261221_test_room_presence.test.sql'));

const policies = [...migration.matchAll(/create policy (\w+) on realtime\.messages for (\w+) to (\w+) (?:using|with check) \((.*?)\);/g)]
  .map(([, name, command, role, rule]) => ({ name, command, role, rule: rule.trim() }));

test('the migration adds exactly a listen and a track policy, for signed-in accounts only', () => {
  assert.deepEqual(policies.map(p => [p.name, p.command, p.role]), [
    ['pw_presence_room_members_listen', 'select', 'authenticated'],
    ['pw_presence_room_members_track', 'insert', 'authenticated'],
  ]);
  assert.doesNotMatch(migration, /\banon\b|\bpublic\b(?!\.pw_room)|security definer|grant /);
});

test('both policies are presence only and pass only for a readable room on its own presence topic', () => {
  for (const { name, rule } of policies) {
    assert.match(rule, /^realtime\.messages\.extension = 'presence' and /, name);
    // Membership is the pw_room read policy: no allowlist of its own, no topic other than pw-presence:<room id>.
    assert.match(rule, /exists \(select 1 from public\.pw_room r where 'pw-presence:' \|\| r\.id = \(select realtime\.topic\(\)\)\)/, name);
    assert.doesNotMatch(rule, /\bor\b|true\)|like|uuid/, name);
  }
});

test('the rollback drops both policies and nothing else', () => {
  assert.equal(rollback, 'drop policy if exists pw_presence_room_members_listen on realtime.messages; drop policy if exists pw_presence_room_members_track on realtime.messages;');
});

test('the database test covers members, outsiders and other rooms, and leaves nothing behind', () => {
  assert.match(dbTest, /^begin;/);
  assert.match(dbTest, /rollback;$/);
  for (const label of ['owner joins the private room presence', 'partner joins the private room presence', 'a member of the other room is refused',
    'a signed-in outsider is refused', 'a signed-out visitor is refused', 'the owner is refused the testers room presence']) {
    assert.ok(dbTest.includes(label), label);
  }
});
