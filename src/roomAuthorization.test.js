import test from 'node:test';
import assert from 'node:assert/strict';
import { isAllowedRoomUser } from './roomAuthorization.js';

test('allows only the configured room members', () => {
  assert.equal(isAllowedRoomUser('0f86bdcd-85bd-4f55-b91f-443ed3a5ef7b'), true);
  assert.equal(isAllowedRoomUser('e976d007-5068-4093-bb3b-c469ee345ed4'), true);
  assert.equal(isAllowedRoomUser('00000000-0000-0000-0000-000000000000'), false);
  assert.equal(isAllowedRoomUser(undefined), false);
  assert.equal(isAllowedRoomUser(null), false);
});
