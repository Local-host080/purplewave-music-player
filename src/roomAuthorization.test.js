import test from 'node:test';
import assert from 'node:assert/strict';
import { getAllowedRoomUserIds, isAllowedRoomUser } from './roomAuthorization.js';

const PRODUCTION_URL = 'https://lilwdyxusazhmdijhxzc.supabase.co';
const TEST_URL = 'https://txoezowtmrhrltnkzpsw.supabase.co';
const PRODUCTION_IDS = ['0f86bdcd-85bd-4f55-b91f-443ed3a5ef7b', 'e976d007-5068-4093-bb3b-c469ee345ed4'];
const TEST_IDS = ['d7556f6b-5b54-4fb0-a1fa-358c7d611e3f', '98f1aa6d-ff4e-40c0-871d-a602233029df'];
const OUTSIDER = '00000000-0000-0000-0000-000000000000';

test('production keeps exactly its two room members', () => {
  assert.deepEqual([...getAllowedRoomUserIds(PRODUCTION_URL)].sort(), [...PRODUCTION_IDS].sort());
  for (const id of PRODUCTION_IDS) assert.equal(isAllowedRoomUser(id, PRODUCTION_URL), true);
});

test('Test_purplewave allows exactly its two intended room members', () => {
  assert.deepEqual([...getAllowedRoomUserIds(TEST_URL)].sort(), [...TEST_IDS].sort());
  for (const id of TEST_IDS) assert.equal(isAllowedRoomUser(id, TEST_URL), true);
});

test('production never accepts test account IDs, and test never accepts production IDs', () => {
  for (const id of TEST_IDS) assert.equal(isAllowedRoomUser(id, PRODUCTION_URL), false);
  for (const id of PRODUCTION_IDS) assert.equal(isAllowedRoomUser(id, TEST_URL), false);
});

test('rejects unauthorized users and non-ID values', () => {
  for (const url of [PRODUCTION_URL, TEST_URL]) {
    assert.equal(isAllowedRoomUser(OUTSIDER, url), false);
    assert.equal(isAllowedRoomUser(undefined, url), false);
    assert.equal(isAllowedRoomUser(null, url), false);
    assert.equal(isAllowedRoomUser({ id: PRODUCTION_IDS[0] }, url), false);
    assert.equal(isAllowedRoomUser('owner@example.com', url), false);
  }
});

test('missing, malformed or unknown configuration fails closed', () => {
  const badUrls = [
    undefined, null, '', 'not a url',
    'https://unknownproject.supabase.co',
    'http://lilwdyxusazhmdijhxzc.supabase.co',
    'https://lilwdyxusazhmdijhxzc.supabase.co.evil.example',
    'https://evil.example/lilwdyxusazhmdijhxzc.supabase.co',
    'https://lilwdyxusazhmdijhxzc.example.com',
    'https://constructor.supabase.co',
    'https://__proto__.supabase.co',
  ];
  for (const url of badUrls) {
    assert.equal(getAllowedRoomUserIds(url).size, 0, String(url));
    for (const id of [...PRODUCTION_IDS, ...TEST_IDS]) assert.equal(isAllowedRoomUser(id, url), false, String(url));
  }
});

test('without a Supabase URL in the environment, nobody is allowed', () => {
  // node --test has no Vite env, so the default argument resolves to undefined.
  for (const id of [...PRODUCTION_IDS, ...TEST_IDS]) assert.equal(isAllowedRoomUser(id), false);
});
