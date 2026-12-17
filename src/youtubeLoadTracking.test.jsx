import React from 'react';
import { render, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Phase D.3, phase 2: every YouTube load or cue the app makes is recorded as pending first, then sent to
// the player in the same call. These tests drive the real App through each path a user can reach.
vi.stubEnv('VITE_SUPABASE_URL', 'https://lilwdyxusazhmdijhxzc.supabase.co');

const state = vi.hoisted(() => ({ log: [], roomHandler: null }));

// Pass-through wrappers around the real helpers, so the order of "record" and "player call" can be seen.
vi.mock('./youtubeIframeSelection.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    recordPendingLoad: (tracker, videoId, now) => {
      const pending = actual.recordPendingLoad(tracker, videoId, now);
      state.log.push({ kind: 'record', videoId, now, pending: { ...pending } });
      return pending;
    },
    requestTrackedPlayerVideo: (tracker, player, method, videoId, startSeconds, now) => {
      state.log.push({ kind: 'request', method, videoId, startSeconds, now, tracker });
      return actual.requestTrackedPlayerVideo(tracker, player, method, videoId, startSeconds, now);
    },
  };
});

vi.mock('./supabaseClient', () => {
  const session = { user: { id: '0f86bdcd-85bd-4f55-b91f-443ed3a5ef7b' } };
  const from = (table) => {
    if (table === 'pw_provider_settings') return { select: async () => ({ data: ['jiosaavn', 'gaana', 'youtube'].map(provider_id => ({ provider_id, enabled: true })), error: null }) };
    const prefs = table === 'pw_user_preferences' ? { playback_mode: 'together', share_activity: false } : null;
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
    from, channel: () => channel, removeChannel: () => {}, rpc: async () => ({ data: null, error: null }),
  } };
});
const { default: App } = await import('./App.jsx');

afterEach(() => {
  cleanup(); localStorage.clear(); vi.unstubAllGlobals(); delete window.YT;
  Object.assign(state, { log: [], roomHandler: null });
});

const settle = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });

// A player like the real one: UNSTARTED (-1) while loading, CUED (5) after a cue.
async function open({ ready = true } = {}) {
  const yt = { videoId: null, time: 0, state: -1 };
  const lastTracker = () => [...state.log].reverse().find(e => e.kind === 'request')?.tracker;
  const method = name => ({ videoId, startSeconds }) => {
    state.log.push({ kind: 'player', name, videoId, startSeconds, pendingAtCall: lastTracker()?.current && { ...lastTracker().current } });
    Object.assign(yt, { videoId, time: startSeconds || 0, state: name === 'cueVideoById' ? 5 : -1 });
  };
  const player = {
    loadVideoById: method('loadVideoById'), cueVideoById: method('cueVideoById'),
    seekTo: (seconds) => { yt.time = seconds; }, getVideoData: () => ({ video_id: yt.videoId }), getCurrentTime: () => yt.time,
    getDuration: () => 300, getPlayerState: () => yt.state, playVideo() {}, pauseVideo() {}, setVolume() {}, mute() {}, unMute() {}, destroy() {},
  };
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ items: [] }) })));
  window.YT = {
    PlayerState: { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 },
    Player: function Player(_, options) { state.log.push({ kind: 'construct', videoId: options.videoId }); yt.events = options.events; return player; },
  };
  const view = render(<App />);
  await waitFor(() => expect(yt.events).toBeDefined());
  const makeReady = async () => { act(() => yt.events.onReady({ target: player })); await settle(); };
  if (ready) await makeReady();
  const slider = () => view.container.querySelector('.player-bar .seek-slider');
  return { ...view, yt, player, slider, makeReady };
}

const playerCalls = () => state.log.filter(e => e.kind === 'player');
// Each player call must directly follow its "request" entry, with the matching pending load already recorded.
function expectTracked(call) {
  const index = state.log.indexOf(call);
  const request = state.log[index - 1];
  expect(request).toMatchObject({ kind: 'request', method: call.name === 'loadVideoById' ? 'load' : 'cue', videoId: call.videoId, startSeconds: call.startSeconds });
  expect(call.pendingAtCall).toEqual({ videoId: call.videoId, startedAt: request.now });
  expect(Number.isFinite(request.now)).toBe(true);
}

describe('YouTube load tracking', () => {
  it('records the initial video before the player is created', async () => {
    await open({ ready: false });
    const construct = state.log.findIndex(e => e.kind === 'construct');
    const record = state.log.findIndex(e => e.kind === 'record');
    expect(record).toBeGreaterThanOrEqual(0);
    expect(record).toBeLessThan(construct);
    expect(state.log[record].videoId).toBe(state.log[construct].videoId);
    expect(state.log[record].pending).toEqual({ videoId: state.log[construct].videoId, startedAt: state.log[record].now });
  });

  it('the load effect cues the current song when the player is ready, tracked first', async () => {
    await open();
    const calls = playerCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ name: 'cueVideoById', startSeconds: 0 });
    expectTracked(calls[0]);
  });

  it('tapping a song loads it inside the tap, tracked first, from 0:00', async () => {
    const app = await open();
    const before = playerCalls().length;
    fireEvent.click(app.container.querySelector('.primary-button'));
    // No await: the player call happened synchronously within the click.
    const calls = playerCalls().slice(before);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ name: 'loadVideoById', startSeconds: 0 });
    expectTracked(calls[0]);
  });

  it('a song tapped before the player is ready is loaded by the load effect, tracked first', async () => {
    const app = await open({ ready: false });
    fireEvent.click(app.container.querySelector('.primary-button'));
    expect(playerCalls()).toHaveLength(0);
    await app.makeReady();
    const calls = playerCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ name: 'loadVideoById', startSeconds: 0 });
    expectTracked(calls[0]);
  });

  it('a seek while the song is loading reloads it at the chosen time, tracked first', async () => {
    const app = await open();
    fireEvent.click(app.container.querySelector('.primary-button'));
    const before = playerCalls().length;
    fireEvent.change(app.slider(), { target: { value: '90' } });
    const calls = playerCalls().slice(before);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ name: 'loadVideoById', startSeconds: 90 });
    expectTracked(calls[0]);
    expect(app.yt.time).toBe(90);
  });

  it('a seek on a cued, paused song cues it again at the chosen time, tracked first', async () => {
    const app = await open();
    const before = playerCalls().length;
    fireEvent.change(app.slider(), { target: { value: '45' } });
    const calls = playerCalls().slice(before);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ name: 'cueVideoById', startSeconds: 45 });
    expectTracked(calls[0]);
  });

  it('a room seek for a song that has not started reloads it at the room position, tracked first', async () => {
    const app = await open();
    await waitFor(() => expect(state.roomHandler).toBeTypeOf('function'));
    const row = (seq, position, type) => ({ new: {
      id: 'purplewave-private', current_video_id: 'abcdefghijk', playback_position: position, is_playing: true,
      command_seq: seq, command_id: `remote-${seq}`, command_by: 'someone-else', command_type: type, updated_at: new Date().toISOString(),
    } });
    act(() => state.roomHandler(row(5, 0, 'track')));
    await settle();
    const roomLoad = playerCalls().at(-1);
    expect(roomLoad).toMatchObject({ name: 'loadVideoById', videoId: 'abcdefghijk' });
    expectTracked(roomLoad);
    expect(app.yt.state).toBe(-1); // still loading
    const before = playerCalls().length;
    act(() => state.roomHandler(row(6, 60, 'seek')));
    await settle();
    const calls = playerCalls().slice(before);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ name: 'loadVideoById', videoId: 'abcdefghijk' });
    expect(calls[0].startSeconds).toBeGreaterThanOrEqual(60);
    expect(calls[0].startSeconds).toBeLessThan(61);
    expectTracked(calls[0]);
  });

  it('every player load or cue in these paths was tracked', async () => {
    const app = await open();
    fireEvent.click(app.container.querySelector('.primary-button'));
    fireEvent.change(app.slider(), { target: { value: '30' } });
    fireEvent.click(app.container.querySelector('.player-bar [aria-label="Next"]'));
    fireEvent.click(app.container.querySelector('.player-bar [aria-label="Previous"]'));
    await settle();
    const calls = playerCalls();
    expect(calls.length).toBeGreaterThanOrEqual(5);
    calls.forEach(expectTracked);
  });
});
