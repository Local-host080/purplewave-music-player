// Temporary: proves a failing test fails the pull request check. Never merged.
import test from 'node:test';
import assert from 'node:assert/strict';
test('CI probe fails on purpose', () => { assert.equal(1 + 1, 3); });
