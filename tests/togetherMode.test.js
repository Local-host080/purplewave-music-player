import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyRoomPlaybackRow,
  claimRoomEndedEvent,
  createRoomCommandQueue,
  isCurrentRoomAcknowledgement,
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

test('Personal Mode ignores Together room updates', () => {
  assert.deepEqual(classifyRoomPlaybackRow({
    mode: 'personal', incomingSeq: 20, lastSeenSeq: 19,
    lastAppliedPlaybackSeq: 19, hasPendingLocalPlayback: false,
  }), { accept: false, applyPlayback: false });
});
