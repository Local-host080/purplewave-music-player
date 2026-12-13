import React from 'react';
import { render, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ mode: 'together' }));

vi.mock('./supabaseClient', () => {
  const session = { user: { id: '0f86bdcd-85bd-4f55-b91f-443ed3a5ef7b' } };
  const from = (table) => {
    const prefs = table === 'pw_user_preferences' ? { playback_mode: state.mode, share_activity: false } : null;
    const query = new Proxy({}, { get: (_, key) => {
      if (key === 'then') return resolve => resolve({ data: [], error: null });
      if (key === 'maybeSingle' || key === 'single') return async () => ({ data: prefs, error: null });
      return () => query;
    } });
    return query;
  };
  const channel = { on: () => channel, subscribe: () => channel, track: async () => {}, send: async () => {}, presenceState: () => ({}) };
  return { supabase: {
    auth: { getSession: async () => ({ data: { session } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
    from, channel: () => channel, removeChannel: () => {}, rpc: async () => ({ data: null, error: null }),
  } };
});
const { default: App } = await import('./App.jsx');

afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); delete window.YT; state.mode = 'together'; });

async function open() {
  const yt = { videoId: null };
  const player = {
    loadVideoById: ({ videoId }) => { yt.videoId = videoId; }, cueVideoById: ({ videoId }) => { yt.videoId = videoId; },
    getVideoData: () => ({ video_id: yt.videoId }), getCurrentTime: () => 0, getDuration: () => 0, getPlayerState: () => 1,
    playVideo() {}, pauseVideo() {}, seekTo() {}, setVolume() {}, mute() {}, unMute() {}, destroy() {},
  };
  vi.stubGlobal('fetch', async () => ({ ok: true }));
  window.YT = {
    PlayerState: { ENDED: 0, PLAYING: 1, PAUSED: 2 },
    Player: function Player(_, options) { yt.events = options.events; return player; },
  };
  const { container } = render(<App />);
  await waitFor(() => expect(yt.events).toBeDefined());
  act(() => yt.events.onReady({ target: player }));
  const click = selector => fireEvent.click(container.querySelector(selector));
  const title = () => container.querySelector('.player-bar .player-track strong').textContent;
  const control = index => fireEvent.click(container.querySelectorAll('.player-bar .control-buttons button')[index]);
  const end = () => act(() => yt.events.onStateChange({ data: 0, target: player }));
  return { container, click, title, end, previous: () => control(1), next: () => control(3) };
}

describe('playback order', () => {
  it('Previous returns to the first song played', async () => {
    const app = await open();
    app.click('.primary-button');
    const first = app.title();
    app.next();
    expect(app.title()).not.toBe(first);
    app.previous();
    expect(app.title()).toBe(first);
  });

  it('Previous works with a saved queue that left out the first song', async () => {
    const app = await open();
    app.click('.primary-button');
    const first = app.title();
    app.next();
    const second = app.title();
    cleanup();
    const saved = JSON.parse(localStorage.getItem('purplewave-session-recovery-v1') || '{}');
    const reopened = await (async () => {
      const queue = (saved.queue || []).filter(t => t.title !== first);
      localStorage.setItem('purplewave-session-recovery-v1', JSON.stringify({ ...saved, queue }));
      return open();
    })();
    expect(reopened.title()).toBe(second);
    reopened.previous();
    expect(reopened.title()).toBe(first);
  });

  it('keeps Now Playing open when skipping', async () => {
    const app = await open();
    app.click('.player-track');
    app.next();
    app.previous();
    expect(app.container.querySelector('.mobile-player-overlay')).not.toBeNull();
  });

  it('plays the next song when one ends in Personal Mode', async () => {
    state.mode = 'personal';
    const app = await open();
    await waitFor(() => expect(app.container.textContent).toContain('Personal playback'));
    app.click('.primary-button');
    const first = app.title();
    app.end();
    expect(app.title()).not.toBe(first);
  });

  it('falls back from the broken demo source to the real player', async () => {
    state.mode = 'personal';
    const app = await open();
    await waitFor(() => expect(app.container.textContent).toContain('Personal playback'));
    const button = text => [...app.container.querySelectorAll('button')].find(b => b.textContent === text);
    fireEvent.click(button('Settings'));
    app.click('[aria-label="Break the demo source"]');
    fireEvent.click(button('Play current song'));
    await waitFor(() => expect(app.container.querySelector('.pw-demo-sources [role="status"]').textContent).toBe('Playing from YouTube.'));
  });
});
