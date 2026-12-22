import React from 'react';
import { render, waitFor, cleanup, act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The mocked session is a Test_purplewave room member, so point the room allowlist at that project.
vi.stubEnv('VITE_SUPABASE_URL', 'https://txoezowtmrhrltnkzpsw.supabase.co');

const HELLO = 'YQHsXMglC9A';
const state = vi.hoisted(() => ({ room: null, roomGate: null, channelHandlers: {} }));

vi.mock('./supabaseClient', () => {
  const session = { user: { id: 'd7556f6b-5b54-4fb0-a1fa-358c7d611e3f' } };
  const from = (table) => {
    if (table === 'pw_provider_settings') return { select: async () => ({ data: [
      { provider_id: 'jiosaavn', enabled: true }, { provider_id: 'gaana', enabled: true }, { provider_id: 'youtube', enabled: true },
    ], error: null }) };
    const single = async () => {
      if (table === 'pw_room') { await state.roomGate; return { data: state.room, error: null }; }
      if (table === 'pw_user_preferences') return { data: { playback_mode: 'together', share_activity: false }, error: null };
      return { data: null, error: null };
    };
    const query = new Proxy({}, { get: (_, key) => {
      if (key === 'then') return resolve => resolve({ data: [], error: null });
      if (key === 'maybeSingle' || key === 'single') return single;
      return () => query;
    } });
    return query;
  };
  const channel = { on: (type, _filter, handler) => { state.channelHandlers[type] = handler; return channel; }, subscribe: () => channel, track: async () => {}, send: async () => {}, presenceState: () => ({}) };
  return { supabase: {
    auth: { getSession: async () => ({ data: { session } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
    from, channel: () => channel, removeChannel: () => {}, rpc: async () => ({ data: null, error: null }),
  } };
});
const { default: App } = await import('./App.jsx');

afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); delete window.YT; state.room = null; state.roomGate = null; state.channelHandlers = {}; });

// Like the real IFrame player: while a video loads, getPlayerState() is unknown (undefined) or UNSTARTED,
// and a seekTo sent in that window throws the load away, so playback starts from 0:00. Reproduced in
// Chrome on a refreshed tab: loadVideoById at 52 s plus seekTo(52) in the same tick played from 0 s.
function mountWithPlayer({ realLoading = false } = {}) {
  const calls = [];
  const yt = { videoId: null, time: 0, state: undefined };
  const player = {
    loadVideoById: ({ videoId, startSeconds }) => { calls.push(['load', videoId, startSeconds]); yt.videoId = videoId; yt.time = startSeconds || 0; yt.state = undefined; },
    cueVideoById: ({ videoId, startSeconds }) => { calls.push(['cue', videoId, startSeconds]); yt.videoId = videoId; yt.time = startSeconds || 0; yt.state = undefined; },
    seekTo: (seconds) => { calls.push(['seek', yt.videoId, seconds]); yt.time = realLoading && yt.state === undefined ? 0 : seconds; },
    getVideoData: () => ({ video_id: yt.videoId }), getCurrentTime: () => yt.time, getDuration: () => 367, getPlayerState: () => (realLoading ? yt.state : 1),
    playVideo() {}, pauseVideo() {}, setVolume() {}, mute() {}, unMute() {}, destroy() {},
  };
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ items: [] }) })));
  window.YT = { PlayerState: { ENDED: 0, PLAYING: 1, PAUSED: 2 }, Player: function Player(_, options) { yt.events = options.events; return player; } };
  render(<App />);
  return { calls, yt, player, ready: () => act(() => yt.events.onReady({ target: player })) };
}

// The position the shared room says playback has reached right now.
const roomPosition = () => state.room.playback_position + (Date.now() - new Date(state.room.updated_at).getTime()) / 1000;

function rejoinScenario() {
  // This device last saw the song at 40 s; the room moved on to 151 s, 20 s ago, and is still playing.
  localStorage.setItem('purplewave-session-recovery-v1:d7556f6b-5b54-4fb0-a1fa-358c7d611e3f', JSON.stringify({
    current: { id: HELLO, title: 'Hello', artist: 'Adele', duration: '4:55' }, playing: true, position: 40, savedAt: Date.now(),
  }));
  state.room = { id: 'purplewave-testers', current_video_id: HELLO, playback_position: 151, is_playing: true,
    command_seq: 11, command_id: 'c11', command_by: 'other', command_type: 'seek', updated_at: new Date(Date.now() - 20000).toISOString() };
}

describe('rejoining Together Mode after a refresh', () => {
  it('starts at the room position when the room loads before the player is ready', async () => {
    rejoinScenario();
    const app = mountWithPlayer();
    await waitFor(() => expect(app.yt.events).toBeDefined());
    await waitFor(() => expect(document.body.textContent).toContain('Together room connected'));
    app.ready();
    await waitFor(() => expect(app.calls.length).toBeGreaterThan(0));
    expect(app.yt.videoId).toBe(HELLO);
    expect(app.yt.time).toBeGreaterThan(roomPosition() - 3);
  });

  it('keeps the title of the song already showing when the room confirms it', async () => {
    rejoinScenario();
    // A song outside the built-in list, as a search result is.
    localStorage.setItem('purplewave-session-recovery-v1:d7556f6b-5b54-4fb0-a1fa-358c7d611e3f', localStorage.getItem('purplewave-session-recovery-v1:d7556f6b-5b54-4fb0-a1fa-358c7d611e3f').replace(HELLO, 'srch0000001'));
    state.room.current_video_id = 'srch0000001';
    mountWithPlayer();
    await waitFor(() => expect(document.body.textContent).toContain('Together room connected'));
    expect(document.querySelector('.player-bar .player-track strong').textContent).toBe('Hello');
  });

  it('moves to the room position when the player is ready before the room loads', async () => {
    rejoinScenario();
    let releaseRoom;
    state.roomGate = new Promise(resolve => { releaseRoom = resolve; });
    const app = mountWithPlayer();
    await waitFor(() => expect(app.yt.events).toBeDefined());
    app.ready();
    await waitFor(() => expect(app.calls.length).toBeGreaterThan(0));
    await act(async () => { releaseRoom(); });
    await waitFor(() => expect(document.body.textContent).toContain('Together room connected'));
    await waitFor(() => expect(app.yt.time).toBeGreaterThan(roomPosition() - 3));
    expect(app.yt.videoId).toBe(HELLO);
  });

  it('does not restart from 0:00 when the room loads before the player is ready (real loading)', async () => {
    rejoinScenario();
    const app = mountWithPlayer({ realLoading: true });
    await waitFor(() => expect(app.yt.events).toBeDefined());
    await waitFor(() => expect(document.body.textContent).toContain('Together room connected'));
    app.ready();
    await waitFor(() => expect(app.calls.length).toBeGreaterThan(0));
    expect(app.yt.videoId).toBe(HELLO);
    expect(app.yt.time).toBeGreaterThan(roomPosition() - 3);
  });

  it('still reaches the room position when the room arrives while the video is loading (real loading)', async () => {
    rejoinScenario();
    let releaseRoom;
    state.roomGate = new Promise(resolve => { releaseRoom = resolve; });
    const app = mountWithPlayer({ realLoading: true });
    await waitFor(() => expect(app.yt.events).toBeDefined());
    app.ready();
    await waitFor(() => expect(app.calls.length).toBeGreaterThan(0));
    expect(app.yt.state).toBeUndefined(); // the saved-position load is still in progress
    await act(async () => { releaseRoom(); });
    await waitFor(() => expect(document.body.textContent).toContain('Together room connected'));
    await waitFor(() => expect(app.yt.time).toBeGreaterThan(roomPosition() - 3));
    expect(app.yt.videoId).toBe(HELLO);
  });
});

// Supabase confirms a channel join before it checks the postgres_changes subscription, then reports a
// rejected subscription (for example, a table missing from the supabase_realtime publication) only as a
// `system` message. The room must not keep saying "connected" while live updates are not arriving.
describe('Together room live update status', () => {
  const liveError = { extension: 'postgres_changes', status: 'error', message: 'Unable to subscribe to changes with given parameters.', channel: 'purplewave-room-changes' };
  const statusText = () => document.body.textContent;

  it('reports live updates as unavailable when Supabase rejects the subscription', async () => {
    rejoinScenario();
    const app = mountWithPlayer();
    await waitFor(() => expect(app.yt.events).toBeDefined());
    await waitFor(() => expect(statusText()).toContain('Together room connected'));
    expect(state.channelHandlers.system).toBeTypeOf('function');
    act(() => state.channelHandlers.system(liveError));
    expect(statusText()).toContain('live updates unavailable');
    expect(statusText()).not.toContain('Together room connected');
  });

  it('keeps reporting the failure when another room row arrives', async () => {
    rejoinScenario();
    const app = mountWithPlayer();
    await waitFor(() => expect(app.yt.events).toBeDefined());
    await waitFor(() => expect(statusText()).toContain('Together room connected'));
    act(() => state.channelHandlers.system(liveError));
    act(() => state.channelHandlers.postgres_changes({ new: { ...state.room, command_seq: 12, command_id: 'c12', updated_at: new Date().toISOString() } }));
    expect(statusText()).toContain('live updates unavailable');
  });

  it('returns to connected once Supabase confirms the subscription', async () => {
    rejoinScenario();
    const app = mountWithPlayer();
    await waitFor(() => expect(app.yt.events).toBeDefined());
    await waitFor(() => expect(statusText()).toContain('Together room connected'));
    act(() => state.channelHandlers.system(liveError));
    act(() => state.channelHandlers.system({ ...liveError, status: 'ok', message: 'Subscribed to PostgreSQL' }));
    expect(statusText()).toContain('Together room connected');
  });
});
