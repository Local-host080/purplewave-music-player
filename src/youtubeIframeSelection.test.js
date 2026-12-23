import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PENDING_LOAD_TIMEOUT_MS, isValidVideoId, parseYoutubeUrlVideoId, readSampleVideoId,
  beginPendingLoad, isLoadPending, settlePendingLoad, classifyPlayerSample,
  recordPendingLoad, requestTrackedPlayerVideo,
} from './youtubeIframeSelection.js';
import { readFileSync } from 'node:fs';

const playingState = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 };
const APP = 'kJQP7kiw5Fk'; // the app's active song
const OTHER = 'JGwWNGJdvx8'; // a different video in the player
const OLD = 'OPf0YbXqDm0'; // a song played earlier

const url = id => `https://www.youtube.com/watch?v=${id}`;
const sample = (at, currentTime, { id = OTHER, state = playingState.PLAYING, videoUrl = url(id), dataVideoId = id } = {}) => ({ at, state, dataVideoId, videoUrl, currentTime });
const ctx = (extra = {}) => ({ youtubeAllowed: true, activeVideoId: APP, pendingLoad: null, playingState, ...extra });

// Feeds samples through the classifier as the caller's clock would, carrying the candidate along.
function run(samples, context = ctx()) {
  let previous = null;
  return samples.map(s => {
    const out = classifyPlayerSample(previous, s, typeof context === 'function' ? context(s) : context);
    previous = out.candidate;
    return out;
  });
}
const results = outs => outs.map(o => o.result);

test('the same video as the app stays "none"', () => {
  const outs = run([sample(0, 10, { id: APP }), sample(500, 10.5, { id: APP }), sample(1000, 11, { id: APP })]);
  assert.deepEqual(results(outs), ['none', 'none', 'none']);
  assert.equal(outs[2].reason, 'same-video');
});

test('a different video in only one sample is not enough', () => {
  const outs = run([sample(0, 10, { id: APP }), sample(500, 1), sample(1000, 11, { id: APP })]);
  assert.deepEqual(results(outs), ['none', 'none', 'none']);
  assert.equal(outs[1].reason, 'first-sample');
});

test('a different video steady across two samples asks for confirmation, never adopts', () => {
  const outs = run([sample(0, 1), sample(500, 1.5), sample(1000, 2)]);
  assert.deepEqual(results(outs), ['none', 'confirm', 'confirm']);
  assert.equal(outs[1].candidate.videoId, OTHER);
  for (const out of outs) assert.notEqual(out.result, 'adopt');
});

test('no result is ever "adopt", whatever the samples', () => {
  const ids = [APP, OTHER, OLD, null, 'bad'];
  const states = Object.values(playingState);
  let previous = null;
  for (let i = 0; i < 400; i++) {
    const id = ids[i % ids.length], state = states[(i * 7) % states.length];
    const out = classifyPlayerSample(previous, sample(i * 500, i * 0.5, { id, state, dataVideoId: id, videoUrl: id && url(id) }), ctx({ youtubeAllowed: i % 11 ? true : undefined }));
    assert.ok(['none', 'confirm'].includes(out.result), out.result);
    previous = out.candidate;
  }
});

test('playback time that does not move forward is not enough', () => {
  assert.deepEqual(results(run([sample(0, 5), sample(500, 5), sample(1000, 4)])), ['none', 'none', 'none']);
  const outs = run([sample(0, 5), sample(500, 5)]);
  assert.equal(outs[1].reason, 'time-not-advancing');
  // Sample time must move forward too.
  assert.deepEqual(results(run([sample(500, 5), sample(500, 6)])), ['none', 'none']);
});

for (const state of ['PAUSED', 'BUFFERING', 'CUED', 'ENDED', 'UNSTARTED']) {
  test(`a ${state} player is not playing, so it is "none" and resets the run`, () => {
    const outs = run([sample(0, 1), sample(500, 1.5, { state: playingState[state] }), sample(1000, 2)]);
    assert.deepEqual(results(outs), ['none', 'none', 'none']);
    assert.equal(outs[1].reason, 'not-playing');
  });
}

test('video ID readings that disagree are "none"', () => {
  const outs = run([sample(0, 1, { dataVideoId: OTHER, videoUrl: url(OLD) }), sample(500, 1.5, { dataVideoId: OTHER, videoUrl: url(OLD) })]);
  assert.deepEqual(results(outs), ['none', 'none']);
  assert.equal(outs[1].reason, 'video-id-mismatch');
});

test('missing or invalid video IDs are "none"', () => {
  const missing = run([sample(0, 1, { dataVideoId: null, videoUrl: null }), sample(500, 1.5, { dataVideoId: null, videoUrl: null })]);
  assert.deepEqual(results(missing), ['none', 'none']);
  assert.equal(missing[1].reason, 'missing-video-id');
  const invalid = run([sample(0, 1, { dataVideoId: 'not an id', videoUrl: url(OTHER) }), sample(500, 1.5, { dataVideoId: 'not an id', videoUrl: url(OTHER) })]);
  assert.deepEqual(results(invalid), ['none', 'none']);
  assert.equal(invalid[1].reason, 'invalid-video-id');
});

test('an unparseable or missing URL proves nothing; the data ID alone is still checked for steadiness', () => {
  for (const videoUrl of [null, '', 'not a url', 'https://example.com/watch?v=JGwWNGJdvx8', 'https://www.youtube.com/embed/JGwWNGJdvx8']) {
    assert.equal(parseYoutubeUrlVideoId(videoUrl), null, String(videoUrl));
    assert.deepEqual(results(run([sample(0, 1, { videoUrl }), sample(500, 1.5, { videoUrl })])), ['none', 'confirm'], String(videoUrl));
  }
});

test('the URL alone can identify the video when getVideoData() gives nothing', () => {
  assert.deepEqual(results(run([sample(0, 1, { dataVideoId: undefined }), sample(500, 1.5, { dataVideoId: undefined })])), ['none', 'confirm']);
  assert.equal(parseYoutubeUrlVideoId('https://youtu.be/JGwWNGJdvx8'), OTHER);
  assert.equal(parseYoutubeUrlVideoId('https://www.youtube.com/watch?v=JGwWNGJdvx8&t=30'), OTHER);
});

test('YouTube switched off is "none"', () => {
  const outs = run([sample(0, 1), sample(500, 1.5)], ctx({ youtubeAllowed: false }));
  assert.deepEqual(results(outs), ['none', 'none']);
  assert.equal(outs[1].reason, 'youtube-not-allowed');
});

test('unknown provider settings fail closed', () => {
  for (const youtubeAllowed of [undefined, null, 'true', 1]) {
    assert.deepEqual(results(run([sample(0, 1), sample(500, 1.5)], ctx({ youtubeAllowed }))), ['none', 'none'], String(youtubeAllowed));
  }
});

test('no active app video, or a malformed one, fails closed', () => {
  for (const activeVideoId of [null, '', 'bad']) {
    assert.deepEqual(results(run([sample(0, 1), sample(500, 1.5)], ctx({ activeVideoId }))), ['none', 'none']);
  }
});

test('an invalid sample fails closed', () => {
  assert.equal(classifyPlayerSample(null, null, ctx()).result, 'none');
  assert.equal(classifyPlayerSample(null, sample(NaN, 1), ctx()).result, 'none');
  assert.equal(classifyPlayerSample(null, sample(0, undefined), ctx()).result, 'none');
});

test('while an app-requested load is pending, a different video is "none"', () => {
  const pendingLoad = beginPendingLoad(APP, 0);
  const outs = run([sample(500, 1), sample(1000, 1.5), sample(1500, 2)], ctx({ pendingLoad }));
  assert.deepEqual(results(outs), ['none', 'none', 'none']);
  assert.equal(outs[2].reason, 'load-pending');
});

test('a pending load expires after the timeout', () => {
  const pending = beginPendingLoad(APP, 1000);
  assert.equal(isLoadPending(pending, 1000), true);
  assert.equal(isLoadPending(pending, 1000 + PENDING_LOAD_TIMEOUT_MS - 1), true);
  assert.equal(isLoadPending(pending, 1000 + PENDING_LOAD_TIMEOUT_MS), false);
  assert.equal(PENDING_LOAD_TIMEOUT_MS, 3000);
});

test('a pending load without a usable time stays pending until a usable time is given', () => {
  const pending = beginPendingLoad(APP, 1000);
  assert.equal(isLoadPending(pending, NaN), true);
  assert.equal(isLoadPending(pending, 500), true); // clock earlier than the load
  assert.equal(isLoadPending(pending, 1000 + PENDING_LOAD_TIMEOUT_MS), false);
  assert.equal(beginPendingLoad('bad', 0), null);
  assert.equal(beginPendingLoad(APP, NaN), null);
});

test('a pending load clears once its video is seen playing', () => {
  const pending = beginPendingLoad(APP, 0);
  assert.equal(settlePendingLoad(pending, sample(500, 0.2, { id: APP, state: playingState.BUFFERING }), { playingState }), pending);
  assert.equal(settlePendingLoad(pending, sample(800, 0.3, { id: OTHER }), { playingState }), pending);
  assert.equal(settlePendingLoad(pending, sample(1000, 0.5, { id: APP }), { playingState }), null);
});

test('a failed app load does not block detection forever', () => {
  // The app asked for APP; the player keeps playing OTHER and never reports APP.
  let pendingLoad = beginPendingLoad(APP, 0);
  let previous = null;
  const seen = [];
  for (let at = 500; at <= 5000; at += 500) {
    const s = sample(at, at / 1000);
    pendingLoad = settlePendingLoad(pendingLoad, s, { playingState });
    const out = classifyPlayerSample(previous, s, ctx({ pendingLoad }));
    previous = out.candidate;
    seen.push([at, out.result]);
  }
  assert.equal(pendingLoad, null);
  assert.ok(seen.filter(([at]) => at < PENDING_LOAD_TIMEOUT_MS).every(([, r]) => r === 'none'));
  assert.deepEqual(seen.find(([, r]) => r === 'confirm'), [PENDING_LOAD_TIMEOUT_MS + 500, 'confirm']);
});

test('a later choice of a previously played video is not permanently suppressed', () => {
  // OLD played, then the app loaded APP. After the load settles, the player steadily plays OLD again.
  let pendingLoad = beginPendingLoad(APP, 0);
  pendingLoad = settlePendingLoad(pendingLoad, sample(400, 0.2, { id: APP }), { playingState });
  assert.equal(pendingLoad, null);
  const outs = run([sample(60_000, 1, { id: OLD }), sample(60_500, 1.5, { id: OLD })], ctx({ pendingLoad }));
  assert.deepEqual(results(outs), ['none', 'confirm']);
  assert.equal(outs[1].candidate.videoId, OLD);
});

test('a candidate for another video does not count toward a new one', () => {
  assert.deepEqual(results(run([sample(0, 1, { id: OLD }), sample(500, 1.5, { id: OTHER }), sample(1000, 2, { id: OTHER })])), ['none', 'none', 'confirm']);
});

test('ID helpers', () => {
  assert.equal(isValidVideoId(OTHER), true);
  for (const bad of [null, undefined, '', 'short', 'JGwWNGJdvx8x', 'JGwWNGJ/vx8', 42]) assert.equal(isValidVideoId(bad), false, String(bad));
  assert.deepEqual(readSampleVideoId({ dataVideoId: OTHER, videoUrl: url(OTHER) }), { videoId: OTHER, reason: null });
  assert.deepEqual(readSampleVideoId({}), { videoId: null, reason: 'missing-video-id' });
  assert.equal(parseYoutubeUrlVideoId('javascript:alert(1)'), null);
  assert.equal(parseYoutubeUrlVideoId('https://m.youtube.com/watch?v=JGwWNGJdvx8'), OTHER);
  assert.equal(parseYoutubeUrlVideoId('https://notyoutube.com/watch?v=JGwWNGJdvx8'), null);
});

// Phase 2: load tracking.
function fakePlayer(tracker) {
  const calls = [];
  const method = name => function (args) { calls.push({ name, args, self: this, pendingAtCall: tracker.current && { ...tracker.current } }); };
  return { calls, loadVideoById: method('loadVideoById'), cueVideoById: method('cueVideoById') };
}

test('a load records the video and time before the player method is called, in the same call', () => {
  const tracker = { current: null };
  const player = fakePlayer(tracker);
  const returned = requestTrackedPlayerVideo(tracker, player, 'load', APP, 42, 1_000);
  assert.equal(returned, true); // a plain value, not a promise: nothing is left to run later
  assert.equal(player.calls.length, 1);
  const [call] = player.calls;
  assert.equal(call.name, 'loadVideoById');
  assert.deepEqual(call.args, { videoId: APP, startSeconds: 42 });
  assert.equal(call.self, player);
  assert.deepEqual(call.pendingAtCall, { videoId: APP, startedAt: 1_000 });
  assert.deepEqual(tracker.current, { videoId: APP, startedAt: 1_000 });
});

test('a cue is tracked the same way and keeps its start position', () => {
  const tracker = { current: null };
  const player = fakePlayer(tracker);
  assert.equal(requestTrackedPlayerVideo(tracker, player, 'cue', OTHER, 0, 2_000), true);
  assert.deepEqual(player.calls.map(c => [c.name, c.args, c.pendingAtCall]), [['cueVideoById', { videoId: OTHER, startSeconds: 0 }, { videoId: OTHER, startedAt: 2_000 }]]);
});

test('start positions are passed through unchanged', () => {
  for (const startSeconds of [0, 1.5, 90, 367.25]) {
    const tracker = { current: null };
    const player = fakePlayer(tracker);
    requestTrackedPlayerVideo(tracker, player, 'load', APP, startSeconds, 0);
    assert.equal(player.calls[0].args.startSeconds, startSeconds);
  }
});

test('a newer load replaces the pending one', () => {
  const tracker = { current: null };
  const player = fakePlayer(tracker);
  requestTrackedPlayerVideo(tracker, player, 'load', APP, 0, 0);
  requestTrackedPlayerVideo(tracker, player, 'cue', OTHER, 5, 700);
  assert.deepEqual(tracker.current, { videoId: OTHER, startedAt: 700 });
});

test('a missing player or method calls nothing and records nothing, as before', () => {
  const tracker = { current: null };
  assert.equal(requestTrackedPlayerVideo(tracker, null, 'load', APP, 0, 0), false);
  assert.equal(requestTrackedPlayerVideo(tracker, {}, 'cue', APP, 0, 0), false);
  assert.equal(requestTrackedPlayerVideo(tracker, fakePlayer(tracker), 'play', APP, 0, 0), false);
  assert.equal(tracker.current, null);
});

test('a load with an unusual ID still counts as pending until the timeout', () => {
  const tracker = { current: null };
  requestTrackedPlayerVideo(tracker, fakePlayer(tracker), 'load', 'abc', 0, 1_000);
  assert.deepEqual(tracker.current, { videoId: null, startedAt: 1_000 });
  assert.equal(isLoadPending(tracker.current, 1_000 + PENDING_LOAD_TIMEOUT_MS - 1), true);
  assert.equal(isLoadPending(tracker.current, 1_000 + PENDING_LOAD_TIMEOUT_MS), false);
  assert.deepEqual(recordPendingLoad(tracker, APP, 5), { videoId: APP, startedAt: 5 });
});

test('a tracked load is settled by a matching PLAYING sample', () => {
  const tracker = { current: null };
  requestTrackedPlayerVideo(tracker, fakePlayer(tracker), 'load', APP, 0, 0);
  assert.equal(settlePendingLoad(tracker.current, sample(400, 0.1, { id: APP, state: playingState.BUFFERING }), { playingState }), tracker.current);
  assert.equal(settlePendingLoad(tracker.current, sample(500, 0.2, { id: APP }), { playingState }), null);
});

test('a tracked load that never plays expires after the Phase 1 timeout', () => {
  const tracker = { current: null };
  requestTrackedPlayerVideo(tracker, fakePlayer(tracker), 'load', APP, 0, 10_000);
  const stillOther = at => sample(at, at / 1000, { id: OTHER });
  assert.equal(settlePendingLoad(tracker.current, stillOther(10_000 + PENDING_LOAD_TIMEOUT_MS - 1), { playingState }), tracker.current);
  assert.equal(settlePendingLoad(tracker.current, stillOther(10_000 + PENDING_LOAD_TIMEOUT_MS), { playingState }), null);
});

// Structural check: the component tests cannot reach every branch (see youtubeLoadTracking.test.jsx),
// so this confirms no load or cue in App.jsx bypasses the helper.
test('App.jsx makes no direct loadVideoById or cueVideoById call', () => {
  const source = readFileSync(new URL('./App.jsx', import.meta.url), 'utf8');
  const direct = source.split('\n').filter(line => /\.(loadVideoById|cueVideoById)\s*(\?\.)?\s*\(/.test(line));
  assert.deepEqual(direct, []);
  assert.equal((source.match(/requestPlayerVideo\(player, '(load|cue)'/g) || []).length, 10);
  assert.equal((source.match(/recordPendingLoad\(pendingLoadRef, initialVideoId, Date\.now\(\)\);\r?\n\s*youtubePlayerRef\.current = new window\.YT\.Player/g) || []).length, 1);
});

// Phase 3: samples too far apart (a suspended or throttled tab) do not count as consecutive.
test('samples further apart than maxSampleGapMs start detection again', () => {
  const context = ctx({ maxSampleGapMs: 1500 });
  const outs = run([sample(0, 1), sample(5_000, 6), sample(5_500, 6.5)], context);
  assert.deepEqual(results(outs), ['none', 'none', 'confirm']);
  assert.equal(outs[1].reason, 'sample-gap');
  assert.deepEqual(results(run([sample(0, 1), sample(1_500, 2.5)], context)), ['none', 'confirm']);
  // Without the option the Phase 1 behaviour is unchanged.
  assert.deepEqual(results(run([sample(0, 1), sample(5_000, 6)])), ['none', 'confirm']);
});
