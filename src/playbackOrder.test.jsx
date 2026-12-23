import React from 'react';
import { render, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The mocked session uses a production room member, so point the room allowlist at production.
vi.stubEnv('VITE_SUPABASE_URL', 'https://lilwdyxusazhmdijhxzc.supabase.co');

const state = vi.hoisted(() => ({ mode: 'together', providers: { jiosaavn: true, gaana: true, youtube: true }, providersError: null, rpcCalls: [], roomHandler: null }));

vi.mock('./supabaseClient', () => {
  const session = { user: { id: '0f86bdcd-85bd-4f55-b91f-443ed3a5ef7b' } };
  const from = (table) => {
    if (table === 'pw_provider_settings') return { select: async () => (state.providersError
      ? { data: null, error: state.providersError }
      : { data: Object.entries(state.providers).map(([provider_id, enabled]) => ({ provider_id, enabled })), error: null }) };
    const prefs = table === 'pw_user_preferences' ? { playback_mode: state.mode, share_activity: false } : null;
    const query = new Proxy({}, { get: (_, key) => {
      if (key === 'then') return resolve => resolve({ data: [], error: null });
      if (key === 'maybeSingle' || key === 'single') return async () => ({ data: prefs, error: null });
      return () => query;
    } });
    return query;
  };
  const channel = { on: (type, _filter, handler) => { if (type === 'postgres_changes') state.roomHandler = handler; return channel; }, subscribe: () => channel, track: async () => {}, send: async () => {}, presenceState: () => ({}) };
  return { supabase: {
    auth: { getSession: async () => ({ data: { session } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
    from, channel: () => channel, removeChannel: () => {}, rpc: async (name, args) => { state.rpcCalls.push({ name, args }); return { data: null, error: null }; },
  } };
});
const { default: App } = await import('./App.jsx');

afterEach(() => {
  cleanup(); localStorage.clear(); vi.unstubAllGlobals(); delete window.YT;
  Object.assign(state, { mode: 'together', providers: { jiosaavn: true, gaana: true, youtube: true }, providersError: null, rpcCalls: [], roomHandler: null });
});

async function open() {
  const yt = { videoId: null };
  const player = {
    loadVideoById: ({ videoId }) => { yt.videoId = videoId; }, cueVideoById: ({ videoId }) => { yt.videoId = videoId; },
    getVideoData: () => ({ video_id: yt.videoId }), getCurrentTime: () => 0, getDuration: () => 0, getPlayerState: () => 1,
    playVideo() { yt.plays += 1; }, pauseVideo() { yt.pauses += 1; }, seekTo() {}, setVolume() {}, mute() {}, unMute() {}, destroy() {},
  };
  yt.plays = 0; yt.pauses = 0;
  yt.fetch = vi.fn(async () => ({ ok: true, json: async () => ({ items: [] }) }));
  vi.stubGlobal('fetch', yt.fetch);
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
  return { container, yt, click, title, end, previous: () => control(1), next: () => control(3), play: () => control(2) };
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
    const saved = JSON.parse(localStorage.getItem('purplewave-session-recovery-v1:0f86bdcd-85bd-4f55-b91f-443ed3a5ef7b') || '{}');
    const reopened = await (async () => {
      const queue = (saved.queue || []).filter(t => t.title !== first);
      localStorage.setItem('purplewave-session-recovery-v1:0f86bdcd-85bd-4f55-b91f-443ed3a5ef7b', JSON.stringify({ ...saved, queue }));
      return open();
    })();
    expect(reopened.title()).toBe(second);
    reopened.previous();
    expect(reopened.title()).toBe(first);
  });

  it('a song queued before anything has played does not trap Next on that song', async () => {
    const app = await open();
    fireEvent.click([...app.container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Explore'));
    fireEvent.click(app.container.querySelectorAll('[aria-label="Add to queue"]')[3]);
    fireEvent.click(app.container.querySelectorAll('.track-name')[0]);
    const seen = [app.title()];
    for (let i = 0; i < 3; i++) { app.next(); seen.push(app.title()); }
    expect(seen[1]).not.toBe(seen[0]); // the queued song plays next
    expect(new Set(seen).size).toBe(4); // and Next then carries on through the library
  });

  it('song rows are not rebuilt on every re-render, so a tap is not lost mid-tap', async () => {
    const app = await open();
    const rowNode = app.container.querySelector('.track-row');
    app.click('.player-bar [aria-label="Shuffle"]'); // any App re-render, like the 500 ms clock while playing
    expect(rowNode.isConnected).toBe(true);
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

describe('seeking', () => {
  // Like the real IFrame player: while a video loads its state is UNSTARTED (-1), and a seekTo sent
  // then throws the load away so playback starts from 0:00 (see togetherRoom.test.jsx).
  async function openLoading() {
    const yt = { videoId: null, time: 0, state: -1, seeks: [] };
    const player = {
      loadVideoById: ({ videoId, startSeconds }) => { Object.assign(yt, { videoId, time: startSeconds || 0, state: -1 }); },
      cueVideoById: ({ videoId, startSeconds }) => { Object.assign(yt, { videoId, time: startSeconds || 0, state: 5 }); },
      seekTo: (seconds) => { yt.seeks.push(seconds); yt.time = yt.state === -1 ? 0 : seconds; },
      getVideoData: () => ({ video_id: yt.videoId }), getCurrentTime: () => yt.time, getDuration: () => 300, getPlayerState: () => yt.state,
      playVideo() {}, pauseVideo() {}, setVolume() {}, mute() {}, unMute() {}, destroy() {},
    };
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ items: [] }) })));
    window.YT = { PlayerState: { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 }, Player: function Player(_, options) { yt.events = options.events; return player; } };
    const { container } = render(<App />);
    await waitFor(() => expect(yt.events).toBeDefined());
    act(() => yt.events.onReady({ target: player }));
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    const slider = () => container.querySelector('.player-bar .seek-slider');
    return { container, yt, slider };
  }

  it('a seek while the song is still loading does not restart it from 0:00', async () => {
    const app = await openLoading();
    fireEvent.click(app.container.querySelector('.primary-button'));
    expect(app.yt.state).toBe(-1);
    fireEvent.pointerDown(app.slider());
    fireEvent.change(app.slider(), { target: { value: '90' } });
    fireEvent.pointerUp(app.slider());
    expect(app.yt.time).toBe(90);
  });

  it('dragging the slider sends one seek, on release, and the clock does not pull it back meanwhile', async () => {
    const app = await openLoading();
    fireEvent.click(app.container.querySelector('.primary-button'));
    act(() => { app.yt.state = 1; app.yt.time = 10; });
    fireEvent.pointerDown(app.slider());
    for (const value of ['40', '80', '120']) fireEvent.change(app.slider(), { target: { value } });
    await act(async () => { await new Promise(r => setTimeout(r, 650)); }); // one tick of the 500 ms clock
    expect(app.slider().value).toBe('120');
    expect(app.yt.seeks).toEqual([]);
    fireEvent.pointerUp(app.slider());
    expect(app.yt.seeks).toEqual([120]);
  });

  it('keyboard seeking still moves the player straight away', async () => {
    const app = await openLoading();
    fireEvent.click(app.container.querySelector('.primary-button'));
    act(() => { app.yt.state = 1; });
    fireEvent.change(app.slider(), { target: { value: '30' } });
    expect(app.yt.seeks).toEqual([30]);
  });
});

describe('shared provider switches', () => {
  const settle = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });
  const toast = app => app.container.querySelector('.toast')?.textContent || '';
  const published = () => state.rpcCalls.filter(c => c.name === 'pw_publish_room_command');

  it('plays through YouTube: JioSaavn and Gaana are on but not configured, so they are skipped', async () => {
    const app = await open();
    await settle();
    app.click('.primary-button');
    expect(app.yt.videoId).toMatch(/^[A-Za-z0-9_-]{11}$/);
    expect(toast(app)).toBe('');
  });

  // The app and the provider manager must agree: JioSaavn and Gaana are not configured, so a song
  // tap plays through YouTube exactly when YouTube's shared switch is on, whatever the other two say.
  it.each([0, 1, 2, 3, 4, 5, 6, 7].map(bits => ({ jiosaavn: Boolean(bits & 4), gaana: Boolean(bits & 2), youtube: Boolean(bits & 1) })))(
    'switch combination %j: a song tap plays only if YouTube is on',
    async combination => {
      state.providers = { ...combination };
      const app = await open();
      await settle();
      app.click('.primary-button');
      if (combination.youtube) {
        expect(app.yt.videoId).toMatch(/^[A-Za-z0-9_-]{11}$/);
        expect(toast(app)).toBe('');
      } else {
        expect(app.yt.videoId).toBeNull();
        expect(toast(app)).toContain('an Admin has turned off YouTube');
        expect(published()).toHaveLength(0);
      }
    },
  );

  it('YouTube off for everyone: a song tap loads nothing and tells the user why', async () => {
    state.providers.youtube = false;
    const app = await open();
    await settle();
    const before = app.title();
    app.click('.primary-button');
    expect(app.yt.videoId).toBeNull();
    expect(app.title()).toBe(before);
    expect(toast(app)).toContain('an Admin has turned off YouTube');
    expect(published()).toHaveLength(0);
  });

  it('settings that cannot be loaded, with no saved copy, keep every provider off', async () => {
    state.providersError = { message: 'offline' };
    const app = await open();
    await settle();
    app.click('.primary-button');
    // The tap asks for the settings once more before it is refused.
    await waitFor(() => expect(toast(app)).toBe('Music providers could not be loaded. Check your connection and try again.'));
    expect(app.yt.videoId).toBeNull();
  });

  it('settings that cannot be loaded fall back to the saved copy from the last load', async () => {
    localStorage.setItem('pw-global-provider-settings', JSON.stringify({ jiosaavn: false, gaana: false, youtube: true }));
    state.providersError = { message: 'offline' };
    const app = await open();
    await settle();
    app.click('.primary-button');
    expect(app.yt.videoId).toMatch(/^[A-Za-z0-9_-]{11}$/);
  });

  it('a saved copy with YouTube off is respected when loading fails', async () => {
    localStorage.setItem('pw-global-provider-settings', JSON.stringify({ jiosaavn: true, gaana: true, youtube: false }));
    state.providersError = { message: 'offline' };
    const app = await open();
    await settle();
    app.click('.primary-button');
    expect(app.yt.videoId).toBeNull();
  });

  it('Next, Previous and the play button do nothing while YouTube is off', async () => {
    state.providers.youtube = false;
    const app = await open();
    await settle();
    const before = app.title();
    app.next();
    app.previous();
    app.play();
    expect(app.title()).toBe(before);
    expect(app.yt.videoId).toBeNull();
    expect(app.yt.plays).toBe(0);
    expect(published()).toHaveLength(0);
  });

  it('autoplay does not move to the next song while YouTube is off', async () => {
    state.mode = 'personal';
    state.providers.youtube = false;
    const app = await open();
    await waitFor(() => expect(app.container.textContent).toContain('Personal playback'));
    await settle();
    const before = app.title();
    app.end();
    expect(app.title()).toBe(before);
    expect(app.yt.videoId).toBeNull();
  });

  it('search is not sent while YouTube is off', async () => {
    state.providers.youtube = false;
    const app = await open();
    await settle();
    const input = app.container.querySelector('.search-box input');
    fireEvent.change(input, { target: { value: 'tum hi ho' } });
    fireEvent.submit(input.closest('form'));
    expect(app.container.textContent).toContain('Search is unavailable: an Admin has turned off YouTube');
    expect(app.yt.fetch.mock.calls.some(([url]) => String(url).includes('googleapis'))).toBe(false);
  });

  it('Together: a room update does not start YouTube here while it is off, and nothing is published back', async () => {
    state.providers.youtube = false;
    const app = await open();
    await settle();
    await waitFor(() => expect(state.roomHandler).toBeTypeOf('function'));
    act(() => state.roomHandler({ new: {
      id: 'purplewave-private', current_video_id: 'abcdefghijk', playback_position: 12, is_playing: true,
      command_seq: 5, command_id: 'remote-1', command_by: 'someone-else', command_type: 'track', updated_at: new Date().toISOString(),
    } }));
    await settle();
    expect(app.title()).toBe('Shared YouTube song'); // the room state is still tracked
    expect(app.yt.videoId).toBeNull();
    expect(app.yt.plays).toBe(0);
    app.play();
    expect(published()).toHaveLength(0);
  });

  it('YouTube switched off mid-song pauses this device only, without telling the room', async () => {
    const app = await open();
    await settle();
    app.click('.primary-button');
    expect(app.yt.videoId).not.toBeNull();
    const publishedBefore = published().length;
    state.providers.youtube = false;
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await settle();
    expect(app.yt.pauses).toBeGreaterThan(0);
    expect(toast(app)).toContain('an Admin has turned off YouTube');
    expect(published()).toHaveLength(publishedBefore);
  });
});
