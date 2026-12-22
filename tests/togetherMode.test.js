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
  createServerClock,
  createDriftMonitor,
  readRoomPlayback,
  roomPositionAt,
  DRIFT_LIMIT_S,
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

test('server time is found from answers, and narrows with each one', () => {
  const clock = createServerClock();
  const near = (expected, within) => assert.ok(Math.abs(clock.now() - Date.now() - expected) <= within, `${clock.now() - Date.now()} is not within ${within} of ${expected}`);
  near(0, 5); // nothing known: the device clock
  // The server is 8000 ms ahead. Date headers have whole seconds, so one answer is only roughly right.
  clock.observe(108000, 100300, 100400, 1000);
  near(8000, 600);
  clock.observe(110000, 102900, 103000, 1000);
  clock.observe(111550, 103500, 103600); // a command answer, to the millisecond
  near(8000, 60);
  clock.observe(Number.NaN, 1, 2); // an answer without a date changes nothing
  near(8000, 60);
});

test('a changed device clock starts the server time over', () => {
  const clock = createServerClock();
  clock.observe(100050, 100000, 100100);
  clock.observe(200050, 230000, 230100); // the device clock jumped 30 s ahead
  assert.ok(Math.abs(clock.now() - Date.now() + 30000) <= 60);
});

test('the room position runs only while the room is playing', () => {
  const row = { current_video_id: 'v', playback_position: '12.5', is_playing: true, updated_at: '2026-12-22T10:00:00Z' };
  const at = Date.parse(row.updated_at);
  assert.equal(roomPositionAt(readRoomPlayback(row), at + 4000), 16.5);
  assert.equal(roomPositionAt(readRoomPlayback(row), at - 4000), 12.5);
  assert.equal(roomPositionAt(readRoomPlayback({ ...row, is_playing: false }), at + 4000), 12.5);
});

test('drift is corrected only when it is large and lasts, and ever less often', () => {
  const monitor = createDriftMonitor();
  const check = (drift, now, extra = {}) => monitor.shouldCorrect({ commandSeq: 1, expected: 50 + drift, actual: 50, duration: 200, now, ...extra });
  for (let t = 0; t < 10000; t += 500) assert.equal(check(DRIFT_LIMIT_S - 0.1, t), false);
  assert.equal(check(5, 10000), false, 'one sample may be a glitch');
  assert.equal(check(0, 10500), false);
  assert.equal(check(5, 11000), false);
  assert.equal(check(-5, 11500), true);
  const corrected = [];
  for (let t = 12000; t <= 120000; t += 500) if (check(5, t)) corrected.push((t - 11500) / 1000);
  assert.deepEqual(corrected, [10, 30, 70]);
  assert.equal(check(5, 121000, { commandSeq: 2 }), false);
  assert.equal(check(5, 121500, { commandSeq: 2 }), true, 'a new room command starts over');
});

test('nothing is corrected past the end of the song', () => {
  const monitor = createDriftMonitor();
  for (let t = 0; t < 5000; t += 500) assert.equal(monitor.shouldCorrect({ commandSeq: 1, expected: 36000, actual: 10, duration: 200, now: t }), false);
});
