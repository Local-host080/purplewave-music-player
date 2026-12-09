import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveYoutubePlaybackEvent } from './youtubePlaybackEvents.js';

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
