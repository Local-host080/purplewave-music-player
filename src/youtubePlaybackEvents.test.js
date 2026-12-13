import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveYoutubePlaybackEvent, getPlaybackDisplayState } from './youtubePlaybackEvents.js';

const playingState = { PLAYING: 1, PAUSED: 2, ENDED: 0 };

test('a delayed PAUSED event cannot stop a newly requested track', () => {
  assert.equal(resolveYoutubePlaybackEvent({
    state: playingState.PAUSED, playingState,
    activeVideoId: 'next-track', eventVideoId: 'next-track', playbackIntent: true,
  }), 'ignore');
});

test('a PAUSED event still updates state after an intentional pause', () => {
  assert.equal(resolveYoutubePlaybackEvent({
    state: playingState.PAUSED, playingState,
    activeVideoId: 'current-track', eventVideoId: 'current-track', playbackIntent: false,
  }), 'paused');
});

test('events belonging to a previous video are ignored', () => {
  for (const state of [playingState.PLAYING, playingState.PAUSED, playingState.ENDED]) {
    assert.equal(resolveYoutubePlaybackEvent({
      state, playingState, activeVideoId: 'next-track',
      eventVideoId: 'previous-track', playbackIntent: true,
    }), 'ignore');
  }
});

test('PLAYING confirms playback and a current intended ENDED event is accepted', () => {
  const event = { playingState, activeVideoId: 'track-a', eventVideoId: 'track-a', playbackIntent: true };
  assert.equal(resolveYoutubePlaybackEvent({ ...event, state: playingState.PLAYING }), 'playing');
  assert.equal(resolveYoutubePlaybackEvent({ ...event, state: playingState.ENDED }), 'ended');
});

test('an ENDED event cannot override an intentional pause', () => {
  assert.equal(resolveYoutubePlaybackEvent({
    state: playingState.ENDED, playingState,
    activeVideoId: 'track-a', eventVideoId: 'track-a', playbackIntent: false,
  }), 'ignore');
});

test('a blocked start never shows Pause in the bar while the dock asks for a tap (#36)', () => {
  // Desired playing (e.g. Together room is_playing or restored session), iframe not started yet.
  assert.deepEqual(getPlaybackDisplayState({ playing: true, needsUserPlay: true }), { showPause: false, showTapToStart: true, toggleAction: 'start' });
  // iframe reported PLAYING.
  assert.deepEqual(getPlaybackDisplayState({ playing: true, needsUserPlay: false }), { showPause: true, showTapToStart: false, toggleAction: 'pause' });
  // Paused: a stale needsUserPlay flag cannot show the tap prompt.
  assert.deepEqual(getPlaybackDisplayState({ playing: false, needsUserPlay: true }), { showPause: false, showTapToStart: false, toggleAction: 'play' });
  assert.deepEqual(getPlaybackDisplayState({ playing: false, needsUserPlay: false }), { showPause: false, showTapToStart: false, toggleAction: 'play' });
});

test('play/pause controls and the tap prompt agree in every state', () => {
  for (const playing of [true, false]) for (const needsUserPlay of [true, false]) {
    const s = getPlaybackDisplayState({ playing, needsUserPlay });
    assert.equal(s.showPause && s.showTapToStart, false);
    assert.equal(s.toggleAction === 'pause', s.showPause);
  }
});
