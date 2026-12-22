import React from 'react';
import { render, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Phase 5: seek feedback loops and player recovery. The mocked session is a Test_purplewave room member.
vi.stubEnv('VITE_SUPABASE_URL', 'https://txoezowtmrhrltnkzpsw.supabase.co');

const HELLO = 'YQHsXMglC9A';
const state = vi.hoisted(() => ({ mode: 'together', room: null, handlers: {}, rpc: [], holdRpc: false }));

vi.mock('./supabaseClient', () => {
  const session = { user: { id: 'd7556f6b-5b54-4fb0-a1fa-358c7d611e3f' } };
  const from = (table) => {
    if (table === 'pw_provider_settings') return { select: async () => ({ data: ['jiosaavn', 'gaana', 'youtube'].map(provider_id => ({ provider_id, enabled: true })), error: null }) };
    const single = async () => {
      if (table === 'pw_room') return { data: state.room, error: null };
      if (table === 'pw_user_preferences') return { data: { playback_mode: state.mode, share_activity: false }, error: null };
      return { data: null, error: null };
    };
    const query = new Proxy({}, { get: (_, key) => {
      if (key === 'then') return resolve => resolve({ data: [], error: null });
      if (key === 'maybeSingle' || key === 'single') return single;
      return () => query;
    } });
    return query;
  };
  const channel = { on: (type, _filter, handler) => { state.handlers[type] = handler; return channel; }, subscribe: () => channel, track: async () => {}, send: async () => {}, presenceState: () => ({}) };
  // Like pw_publish_room_command: writes the room row and answers with it. With holdRpc the answer waits
  // until the test releases it, so the Realtime echo of the same row can arrive first.
  const rpc = (name, args) => new Promise(resolve => {
    const row = { ...state.room, current_video_id: args.p_video_id, playback_position: args.p_position, is_playing: args.p_is_playing,
      command_seq: state.room.command_seq + 1, command_id: args.p_command_id, command_type: args.p_command_type, command_by: session.user.id, updated_at: new Date().toISOString() };
    state.room = row;
    const answer = () => resolve({ data: [row], error: null });
    state.rpc.push({ name, args, row, answer });
    if (!state.holdRpc) answer();
  });
  return { supabase: {
    auth: { getSession: async () => ({ data: { session } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
    from, channel: () => channel, removeChannel: () => {}, rpc,
  } };
});
const { default: App } = await import('./App.jsx');

afterEach(() => {
  cleanup(); localStorage.clear(); vi.unstubAllGlobals(); delete window.YT;
  document.querySelectorAll('script[data-purplewave-youtube-api]').forEach(s => s.remove());
  delete window.onYouTubeIframeAPIReady;
  Object.assign(state, { mode: 'together', room: null, handlers: {}, rpc: [], holdRpc: false });
});

const settle = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });

function fakePlayer() {
  const yt = { videoId: null, time: 0, state: 1, seeks: [], loads: [] };
  const player = {
    loadVideoById: ({ videoId, startSeconds }) => { yt.loads.push(['load', videoId, startSeconds]); Object.assign(yt, { videoId, time: startSeconds || 0 }); },
    cueVideoById: ({ videoId, startSeconds }) => { yt.loads.push(['cue', videoId, startSeconds]); Object.assign(yt, { videoId, time: startSeconds || 0 }); },
    seekTo: (seconds) => { yt.seeks.push(seconds); yt.time = seconds; },
    getVideoData: () => ({ video_id: yt.videoId }), getCurrentTime: () => yt.time, getDuration: () => 300, getPlayerState: () => yt.state,
    playVideo() {}, pauseVideo() {}, setVolume() {}, mute() {}, unMute() {}, destroy() {},
  };
  return { yt, player };
}

async function openTogether() {
  state.room = { id: 'purplewave-private', current_video_id: HELLO, playback_position: 20, is_playing: true, command_seq: 5, command_id: 'c5', command_by: 'other', command_type: 'track', updated_at: new Date().toISOString() };
  const { yt, player } = fakePlayer();
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ items: [] }) })));
  window.YT = { PlayerState: { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 }, Player: function Player(_, options) { yt.events = options.events; return player; } };
  const view = render(<App />);
  await waitFor(() => expect(yt.events).toBeDefined());
  act(() => yt.events.onReady({ target: player }));
  await waitFor(() => expect(document.body.textContent).toContain('Together room connected'));
  await waitFor(() => expect(yt.videoId).toBe(HELLO));
  await settle();
  const slider = () => view.container.querySelector('.player-bar .seek-slider');
  return { ...view, yt, player, slider };
}

describe('Together seek echo (Phase 5, W3)', () => {
  it('a seek is applied once even when the Realtime echo arrives before the publish answer', async () => {
    const app = await openTogether();
    app.yt.seeks.length = 0;
    state.holdRpc = true;
    fireEvent.pointerDown(app.slider());
    fireEvent.change(app.slider(), { target: { value: '120' } });
    fireEvent.pointerUp(app.slider());
    expect(app.yt.seeks).toEqual([120]);
    await waitFor(() => expect(state.rpc.some(c => c.args.p_command_type === 'seek')).toBe(true));
    const sent = state.rpc.find(c => c.args.p_command_type === 'seek');
    // Playback moves on a little before the echo of this device's own command comes back.
    act(() => { app.yt.time = 121.5; });
    await act(async () => { state.handlers.postgres_changes({ new: { ...sent.row, updated_at: new Date(Date.now() - 1500).toISOString() } }); });
    await act(async () => { sent.answer(); });
    await settle();
    expect(app.yt.seeks).toEqual([120]);
  });

  it('a song tap is not sent back to the start by its own early echo', async () => {
    const app = await openTogether();
    app.yt.seeks.length = 0;
    state.holdRpc = true;
    fireEvent.click(app.container.querySelector('.primary-button'));
    await waitFor(() => expect(state.rpc.some(c => c.args.p_command_type === 'track')).toBe(true));
    const sent = state.rpc.find(c => c.args.p_command_type === 'track');
    const loads = app.yt.loads.length;
    act(() => { app.yt.time = 3; });
    await act(async () => { state.handlers.postgres_changes({ new: sent.row }); });
    await act(async () => { sent.answer(); });
    await settle();
    expect(app.yt.seeks).toEqual([]);
    expect(app.yt.loads.length).toBe(loads);
  });

  it('a partner command is still applied after this device has published one', async () => {
    const app = await openTogether();
    fireEvent.pointerDown(app.slider());
    fireEvent.change(app.slider(), { target: { value: '60' } });
    fireEvent.pointerUp(app.slider());
    await settle();
    const partner = { ...state.room, playback_position: 200, command_seq: state.room.command_seq + 1, command_id: 'partner-1', command_by: 'other', command_type: 'seek', is_playing: true, updated_at: new Date().toISOString() };
    await act(async () => { state.handlers.postgres_changes({ new: partner }); });
    await settle();
    expect(app.yt.seeks.at(-1)).toBeGreaterThanOrEqual(200);
  });
});

describe('seek slider presses that are not seeks (Phase 5, W3)', () => {
  it('pressing and releasing the slider without moving it does not seek', async () => {
    const app = await openTogether();
    act(() => { app.yt.time = 42.6; });
    await act(async () => { await new Promise(r => setTimeout(r, 600)); });
    const seeks = app.yt.seeks.length;
    fireEvent.pointerDown(app.slider());
    fireEvent.pointerUp(app.slider());
    expect(app.yt.seeks.length).toBe(seeks);
    expect(state.rpc.filter(c => c.args.p_command_type === 'seek')).toHaveLength(0);
  });

  it('a press the browser cancels to scroll does not seek, and the slider returns to the song time', async () => {
    const app = await openTogether();
    act(() => { app.yt.time = 30; });
    const seeks = app.yt.seeks.length;
    fireEvent.pointerDown(app.slider());
    fireEvent.change(app.slider(), { target: { value: '250' } });
    fireEvent.pointerCancel(app.slider());
    // The browser's trailing change event after the cancelled touch.
    fireEvent.change(app.slider(), { target: { value: app.slider().value } });
    await settle();
    expect(app.yt.seeks.length).toBe(seeks);
    expect(Number(app.slider().value)).toBe(30);
  });

  it('the slider holds whole seconds, so the browser does not report a change nobody made', async () => {
    const app = await openTogether();
    act(() => { app.yt.time = 61.7; });
    await act(async () => { await new Promise(r => setTimeout(r, 600)); });
    // A range input keeps whole steps; the value React wrote must be the one the browser keeps.
    expect(app.slider().getAttribute('value') ?? app.slider().value).toBe(String(Number(app.slider().value)));
    expect(app.slider().value).toBe('61');
  });
});

describe('YouTube player API that fails to load (Phase 5, W5)', () => {
  async function openWithoutApi() {
    state.mode = 'personal';
    state.room = { id: 'purplewave-private', current_video_id: null, playback_position: 0, is_playing: false, command_seq: 0, updated_at: new Date().toISOString() };
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ items: [] }) })));
    const view = render(<App />);
    await waitFor(() => expect(document.querySelector('script[data-purplewave-youtube-api]')).not.toBeNull());
    return view;
  }

  it('says the player could not load, and loads it again when the connection returns', async () => {
    const view = await openWithoutApi();
    const first = document.querySelector('script[data-purplewave-youtube-api]');
    act(() => { first.dispatchEvent(new Event('error')); });
    await waitFor(() => expect(view.container.querySelector('.youtube-player-message.error')?.textContent).toMatch(/could not load/i));
    expect(document.querySelector('script[data-purplewave-youtube-api]')).toBeNull();
    // A song tap clears song errors, but not this one: there is still no player to start.
    fireEvent.click(view.container.querySelector('.primary-button'));
    await settle();
    expect(view.container.querySelector('.youtube-player-message.error')?.textContent).toMatch(/could not load/i);
    expect(view.container.textContent).not.toContain('Tap to play');
    act(() => { window.dispatchEvent(new Event('online')); });
    const retry = document.querySelector('script[data-purplewave-youtube-api]');
    expect(retry).not.toBeNull();
    // The API arrives this time: one player is created and the message clears once it is ready.
    const { yt, player } = fakePlayer();
    let created = 0;
    window.YT = { PlayerState: { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 }, Player: function Player(_, options) { created += 1; yt.events = options.events; return player; } };
    act(() => { window.onYouTubeIframeAPIReady(); });
    expect(created).toBe(1);
    act(() => yt.events.onReady({ target: player }));
    await waitFor(() => expect(view.container.querySelector('.youtube-player-message.error')).toBeNull());
    // Further retry triggers do nothing once the player exists.
    act(() => { window.dispatchEvent(new Event('online')); });
    expect(document.querySelectorAll('script[data-purplewave-youtube-api]').length).toBe(1);
    expect(created).toBe(1);
  });

  it('retries on its own after a while, without the user reloading', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await openWithoutApi();
      act(() => { document.querySelector('script[data-purplewave-youtube-api]').dispatchEvent(new Event('error')); });
      expect(document.querySelector('script[data-purplewave-youtube-api]')).toBeNull();
      await act(async () => { vi.advanceTimersByTime(16000); });
      expect(document.querySelector('script[data-purplewave-youtube-api]')).not.toBeNull();
    } finally { vi.useRealTimers(); }
  });
});
