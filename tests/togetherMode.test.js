import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyRoomPlaybackRow,
  claimRoomEndedEvent,
  createRoomCommandQueue,
  isCurrentRoomAcknowledgement,
  checkRoom,
  nextRoomRetryDelay,
  ROOM_CHECK_RETRY_DELAYS_MS,
} from '../src/togetherMode.js';

test('duplicate ENDED callbacks for one room command claim advancement once', () => {
  const seen = new Set();
  const ended = { commandId: 'cmd-7', commandSeq: 7, videoId: 'track-a' };
  assert.equal(claimRoomEndedEvent(seen, ended), true);
  // Current playback may already point at the next track when the duplicate arrives.
  assert.equal(claimRoomEndedEvent(seen, { ...ended, videoId: 'track-b' }), false);
});

test('stale Realtime rows and RPC acknowledgements cannot roll back observed sequence', () => {
  assert.deepEqual(classifyRoomPlaybackRow({
    mode: 'together', incomingSeq: 8, lastSeenSeq: 9,
    lastAppliedPlaybackSeq: 9, hasPendingLocalPlayback: false,
  }), { accept: false, applyPlayback: false });
  assert.equal(isCurrentRoomAcknowledgement(8, 9), false);
  assert.equal(isCurrentRoomAcknowledgement(9, 9), true);
});

test('equal-sequence refresh confirms ownership without replacing pending local playback', () => {
  assert.deepEqual(classifyRoomPlaybackRow({
    mode: 'together', incomingSeq: 12, lastSeenSeq: 12,
    lastAppliedPlaybackSeq: 11, hasPendingLocalPlayback: true,
  }), { accept: true, applyPlayback: false });
});

test('rapid manual Next commands execute in FIFO order', async () => {
  const queue = createRoomCommandQueue();
  const context = { mode: 'together', userId: 'u1', ready: true };
  const order = [];
  const first = queue.enqueue({ userId: 'u1', getContext: () => context }, async () => { order.push('first'); });
  const second = queue.enqueue({ userId: 'u1', getContext: () => context }, async () => { order.push('second'); });
  await Promise.all([first, second]);
  assert.deepEqual(order, ['first', 'second']);
});

test('queued commands are skipped after invalidation, mode change, or user change', async () => {
  const queue = createRoomCommandQueue();
  let releaseFirst;
  let markFirstStarted;
  const firstGate = new Promise(resolve => { releaseFirst = resolve; });
  const firstStarted = new Promise(resolve => { markFirstStarted = resolve; });
  const context = { mode: 'together', userId: 'u1', ready: true };
  const first = queue.enqueue({ userId: 'u1', getContext: () => context }, async () => {
    markFirstStarted();
    await firstGate;
  });
  let invalidatedCommandRan = false;
  const invalidated = queue.enqueue({ userId: 'u1', getContext: () => context }, () => { invalidatedCommandRan = true; });
  await firstStarted;
  queue.invalidate();
  releaseFirst();
  await Promise.all([first, invalidated]);
  assert.equal(invalidatedCommandRan, false);
  assert.deepEqual(await invalidated, { skipped: true });

  const changedMode = await queue.enqueue(
    { userId: 'u1', getContext: () => ({ ...context, mode: 'personal' }) },
    () => { throw new Error('must not execute'); },
  );
  const changedUser = await queue.enqueue(
    { userId: 'u1', getContext: () => ({ ...context, userId: 'u2' }) },
    () => { throw new Error('must not execute'); },
  );
  assert.deepEqual(changedMode, { skipped: true });
  assert.deepEqual(changedUser, { skipped: true });
});

test('Personal Mode ignores Together room updates', () => {
  assert.deepEqual(classifyRoomPlaybackRow({
    mode: 'personal', incomingSeq: 20, lastSeenSeq: 19,
    lastAppliedPlaybackSeq: 19, hasPendingLocalPlayback: false,
  }), { accept: false, applyPlayback: false });
});

// Deterministic fake timers: the timeout fires only when the test says so.
function fakeTimers() {
  const pending = new Map(); let id = 0;
  return {
    setTimer: (fn, ms) => { pending.set(++id, { fn, ms }); return id; },
    clearTimer: key => pending.delete(key),
    fireAll: () => { for (const [k, t] of [...pending]) { pending.delete(k); t.fn(); } },
    size: () => pending.size,
  };
}

test('room check resolves connected, unprovisioned and error lookups without hanging (#36)', async () => {
  const t = fakeTimers();
  assert.equal((await checkRoom(Promise.resolve({ data: { id: 1 }, error: null }), t)).kind, 'connected');
  assert.equal((await checkRoom(Promise.resolve({ data: null, error: null }), t)).kind, 'unprovisioned');
  assert.equal((await checkRoom(Promise.resolve({ data: null, error: { message: 'boom' } }), t)).kind, 'error');
  assert.equal((await checkRoom(Promise.reject(new TypeError('Load failed')), t)).kind, 'error');
  assert.equal(t.size(), 0, 'timeouts are cleared once the lookup answers');
});

test('a hung room lookup becomes a timeout instead of "Checking" forever', async () => {
  const t = fakeTimers();
  const result = checkRoom(new Promise(() => {}), t);
  t.fireAll();
  assert.deepEqual(await result, { kind: 'timeout', row: null });
});

test('room check retries are bounded and only for failures', () => {
  assert.equal(nextRoomRetryDelay('connected', 0), null);
  assert.equal(nextRoomRetryDelay('unprovisioned', 0), null);
  const delays = [];
  for (let attempt = 0; ; attempt++) { const d = nextRoomRetryDelay('timeout', attempt); if (d === null) break; delays.push(d); }
  assert.deepEqual(delays, ROOM_CHECK_RETRY_DELAYS_MS);
  assert.equal(nextRoomRetryDelay('error', ROOM_CHECK_RETRY_DELAYS_MS.length), null);
});
