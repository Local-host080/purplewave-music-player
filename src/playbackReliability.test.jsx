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
