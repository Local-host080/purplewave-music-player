import React from 'react';
import { render, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

// Phase D.3, phase 3: a different video steadily playing in the YouTube player is offered to the user and
// never adopted on its own. These tests run the real App with the real 500 ms clock and a fake player.
vi.stubEnv('VITE_SUPABASE_URL', 'https://lilwdyxusazhmdijhxzc.supabase.co');

const state = vi.hoisted(() => ({ mode: 'together', providers: { jiosaavn: true, gaana: true, youtube: true }, providersError: null, rpcCalls: [], writes: [], roomHandler: null }));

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
      if (key === 'insert' || key === 'upsert') return (payload) => { state.writes.push({ table, op: key, payload }); return query; };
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
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  Object.assign(state, { mode: 'together', providers: { jiosaavn: true, gaana: true, youtube: true }, providersError: null, rpcCalls: [], writes: [], roomHandler: null });
});

const OTHER = 'abcdefghijk';
const THIRD = 'zyxwvutsrqp';
const wait = ms => act(async () => { await new Promise(r => setTimeout(r, ms)); });

async function open() {
  // Like the real player: getVideoData()/getVideoUrl() describe whatever it is showing now.
  const yt = { videoId: null, state: -1, base: 0, since: 0, title: '', author: '', loads: [] };
  const player = {
    loadVideoById: ({ videoId, startSeconds }) => { yt.loads.push({ method: 'load', videoId, startSeconds }); Object.assign(yt, { videoId, state: -1, base: startSeconds || 0, title: '' }); },
    cueVideoById: ({ videoId, startSeconds }) => { yt.loads.push({ method: 'cue', videoId, startSeconds }); Object.assign(yt, { videoId, state: 5, base: startSeconds || 0, title: '' }); },
    getVideoData: () => ({ video_id: yt.videoId, title: yt.title, author: yt.author }),
    getVideoUrl: () => (yt.videoId ? `https://www.youtube.com/watch?v=${yt.videoId}` : ''),
    getCurrentTime: () => (yt.state === 1 ? yt.base + (Date.now() - yt.since) / 1000 : yt.base),
    getDuration: () => 200, getPlayerState: () => yt.state,
    playVideo() {}, pauseVideo() { if (yt.state === 1) { yt.base = player.getCurrentTime(); yt.state = 2; } }, seekTo() {}, setVolume() {}, mute() {}, unMute() {}, destroy() {},
  };
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ items: [] }) })));
  window.YT = { PlayerState: { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 }, Player: function Player(_, options) { yt.events = options.events; yt.videoId = options.videoId; return player; } };
  const view = render(<App />);
  await waitFor(() => expect(yt.events).toBeDefined());
  act(() => yt.events.onReady({ target: player }));
  await wait(0);
  const q = selector => view.container.querySelector(selector);
  const app = {
    ...view, yt, player,
    title: () => q('.player-bar .player-track strong').textContent,
    prompt: () => q('.iframe-candidate'),
    button: name => [...view.container.querySelectorAll('.iframe-candidate button')].find(b => b.textContent === name),
    // The player plays a video, as if chosen inside it (or started by YouTube).
    playInPlayer: (videoId, { title = 'Iframe Song', author = 'Iframe Channel' } = {}) => Object.assign(yt, { videoId, state: 1, base: 0, since: Date.now(), title, author }),
    // The app's own song confirms PLAYING, which settles the app's pending load.
    appSongPlays: () => Object.assign(yt, { state: 1, since: Date.now() }),
    trackCommands: () => state.rpcCalls.filter(c => c.name === 'pw_publish_room_command' && c.args.p_command_type === 'track'),
  };
  return app;
}
// The app's song plays (settling the pending load), then the player switches to another video.
async function openWithOffer(options, { roomReady = false } = {}) {
  const app = await open();
  if (roomReady) {
    // The Together room row for the song already playing: the room is ready and nothing changes.
    await waitFor(() => expect(state.roomHandler).toBeTypeOf('function'));
    act(() => state.roomHandler({ new: {
      id: 'purplewave-private', current_video_id: app.yt.videoId, playback_position: 0, is_playing: false,
      command_seq: 1, command_id: 'remote-1', command_by: 'someone-else', command_type: 'track', updated_at: new Date().toISOString(),
    } }));
    await wait(0);
  }
  app.appSongPlays();
  await wait(600);
  app.playInPlayer(OTHER, options);
  await waitFor(() => expect(app.prompt()).not.toBeNull(), { timeout: 3000 });
  return app;
}

describe('iframe video selection', () => {
  it('offers a different video only after it plays steadily, and never adopts it', async () => {
    const app = await open();
    app.appSongPlays();
    await wait(600);
    const before = { title: app.title(), loads: app.yt.loads.length, rpc: state.rpcCalls.length, writes: state.writes.length };
    app.playInPlayer(OTHER, { title: 'Iframe Song', author: 'Iframe Channel' });
    await wait(300);
    expect(app.prompt()).toBeNull(); // at most one sample so far
    await waitFor(() => expect(app.prompt()).not.toBeNull(), { timeout: 3000 });
    expect(app.prompt().getAttribute('role')).toBe('region');
    expect(app.prompt().textContent).toContain('YouTube is playing a different video');
    expect(app.prompt().textContent).toContain('Iframe Song · Iframe Channel');
    expect(app.button('Play this in PurpleWave')).toBeDefined();
    expect(app.button('Dismiss')).toBeDefined();
    await wait(1200);
    // Nothing changed on its own: song, player loads, room commands, saved data.
    expect(app.title()).toBe(before.title);
    expect(app.yt.loads).toHaveLength(before.loads);
    expect(state.rpcCalls).toHaveLength(before.rpc);
    expect(state.writes).toHaveLength(before.writes);
    expect(document.querySelectorAll('.iframe-candidate')).toHaveLength(1); // one prompt, not repeated
  });

  it('a different video whose time does not move forward is not offered', async () => {
    const app = await open();
    app.appSongPlays();
    await wait(600);
    app.playInPlayer(OTHER);
    app.yt.since = Infinity; // reports PLAYING but the time never advances (getCurrentTime stays put)
    app.player.getCurrentTime = () => 5;
    await wait(1700);
    expect(app.prompt()).toBeNull();
  });

  it('is not offered without a title to show', async () => {
    const app = await open();
    app.appSongPlays();
    await wait(600);
    app.playInPlayer(OTHER, { title: '' });
    await wait(1700);
    expect(app.prompt()).toBeNull();
  });

  it('nothing is offered while an app-requested load is pending, and a failed load stops blocking after 3 s', async () => {
    const app = await open();
    fireEvent.click(app.container.querySelector('.primary-button')); // the app loads a song
    app.playInPlayer(OTHER); // but the player keeps showing another video
    await wait(2300);
    expect(app.prompt()).toBeNull();
    await waitFor(() => expect(app.prompt()).not.toBeNull(), { timeout: 3000 });
  });

  it('the offer is withdrawn when the app song changes', async () => {
    const app = await openWithOffer(undefined, { roomReady: true });
    // Next needs somewhere to go without a search: a queued song.
    fireEvent.click([...app.container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Explore')); fireEvent.click(app.container.querySelectorAll('[aria-label="Add to queue"]')[2]);
    fireEvent.click(app.container.querySelector('.player-bar [aria-label="Next"]'));
    expect(app.prompt()).toBeNull();
  });

  it('the offer is withdrawn when a Together room update changes the song', async () => {
    const app = await openWithOffer();
    await waitFor(() => expect(state.roomHandler).toBeTypeOf('function'));
    act(() => state.roomHandler({ new: {
      id: 'purplewave-private', current_video_id: THIRD, playback_position: 0, is_playing: false,
      command_seq: 9, command_id: 'remote-9', command_by: 'someone-else', command_type: 'track', updated_at: new Date().toISOString(),
    } }));
    await wait(0);
    expect(app.prompt()).toBeNull();
  });

  it('the offer is withdrawn when YouTube is switched off', async () => {
    const app = await openWithOffer();
    state.providers.youtube = false;
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await wait(700);
    expect(app.prompt()).toBeNull();
    await wait(1200);
    expect(app.prompt()).toBeNull(); // and not offered again while it is off
  });

  it('nothing is offered when the provider settings cannot be loaded', async () => {
    state.providersError = { message: 'network down' };
    const app = await open();
    app.playInPlayer(OTHER);
    await wait(1700);
    expect(app.prompt()).toBeNull();
  });

  it('hiding the tab withdraws the offer and needs fresh samples after it returns', async () => {
    const app = await openWithOffer();
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(app.prompt()).toBeNull();
    await wait(1200);
    expect(app.prompt()).toBeNull(); // no sampling while hidden
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await wait(300);
    expect(app.prompt()).toBeNull(); // old samples do not count
    await waitFor(() => expect(app.prompt()).not.toBeNull(), { timeout: 3000 });
  });

  it('Dismiss changes nothing and the same video is not offered again while it plays', async () => {
    const app = await openWithOffer(undefined, { roomReady: true });
    const before = { title: app.title(), loads: app.yt.loads.length, rpc: state.rpcCalls.length, writes: state.writes.length };
    fireEvent.click(app.button('Dismiss'));
    expect(app.prompt()).toBeNull();
    await wait(1700);
    expect(app.prompt()).toBeNull();
    expect(app.title()).toBe(before.title);
    expect(app.yt.loads).toHaveLength(before.loads);
    expect(state.rpcCalls).toHaveLength(before.rpc);
    expect(state.writes).toHaveLength(before.writes);
    // A different video afterwards can still be offered.
    app.playInPlayer(THIRD, { title: 'Third Song' });
    await waitFor(() => expect(app.prompt()?.textContent).toContain('Third Song'), { timeout: 3000 });
  });

  it('confirming plays the video through the normal song path, inside the tap', async () => {
    const app = await openWithOffer({ title: 'Iframe Song', author: 'Iframe Channel' }, { roomReady: true });
    await wait(600);
    expect(app.trackCommands()).toHaveLength(0); // nothing published before the user chose it
    app.yt.base += 42; // the video is well into playback
    const loads = app.yt.loads.length;
    const playerTime = app.player.getCurrentTime();
    fireEvent.click(app.button('Play this in PurpleWave'));
    // Synchronously within the click: the same load as tapping a song, from where the video was.
    const added = app.yt.loads.slice(loads);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ method: 'load', videoId: OTHER });
    expect(added[0].startSeconds).toBeGreaterThan(42);
    expect(Math.abs(added[0].startSeconds - playerTime)).toBeLessThan(0.25);
    expect(app.prompt()).toBeNull();
    expect(app.title()).toBe('Iframe Song');
    // Together Mode: exactly one track command, for the confirmed video, at that same position.
    await waitFor(() => expect(app.trackCommands()).toHaveLength(1));
    await wait(600);
    expect(app.trackCommands()).toHaveLength(1);
    expect(app.trackCommands()[0].args.p_video_id).toBe(OTHER);
    expect(app.trackCommands()[0].args.p_position).toBe(added[0].startSeconds);
    expect(app.trackCommands()[0].args.p_is_playing).toBe(true);
  });

  it('song taps, Next and Previous still start from 0:00 and publish position 0', async () => {
    const app = await open();
    await waitFor(() => expect(state.roomHandler).toBeTypeOf('function'));
    act(() => state.roomHandler({ new: {
      id: 'purplewave-private', current_video_id: app.yt.videoId, playback_position: 0, is_playing: false,
      command_seq: 1, command_id: 'remote-1', command_by: 'someone-else', command_type: 'track', updated_at: new Date().toISOString(),
    } }));
    await wait(0);
    app.appSongPlays();
    app.yt.base = 30; // the current song is part-way through
    await wait(600);
    const loads = app.yt.loads.length;
    fireEvent.click([...app.container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Explore')); fireEvent.click(app.container.querySelectorAll('[aria-label="Add to queue"]')[2]); // Next plays it without a search
    fireEvent.click(app.container.querySelector('.player-bar [aria-label="Next"]'));
    fireEvent.click(app.container.querySelector('.player-bar [aria-label="Previous"]'));
    fireEvent.click(app.container.querySelector('.track-row .track-art'));
    const added = app.yt.loads.slice(loads);
    expect(added.length).toBeGreaterThanOrEqual(3);
    expect(added.every(l => l.method === 'load' && l.startSeconds === 0)).toBe(true);
    await waitFor(() => expect(app.trackCommands()).toHaveLength(3));
    expect(app.trackCommands().map(c => c.args.p_position)).toEqual([0, 0, 0]);
  });

  it('keyboard focus moves to the Play/Pause button when the offer closes, and is not lost', async () => {
    const app = await openWithOffer();
    const region = app.container.querySelector('[role="region"][aria-labelledby="iframe-candidate-heading"]');
    expect(region.querySelector('#iframe-candidate-heading').textContent).toBe('YouTube is playing a different video');
    app.button('Dismiss').focus();
    fireEvent.click(app.button('Dismiss'));
    expect(document.activeElement).toBe(app.container.querySelector('.player-bar .play-button'));
    // Withdrawn by the app (the player moves on) while focused: focus also lands on Play/Pause.
    app.playInPlayer(THIRD, { title: 'Third Song' });
    await waitFor(() => expect(app.prompt()).not.toBeNull(), { timeout: 3000 });
    app.button('Play this in PurpleWave').focus();
    app.playInPlayer('ABCDEFGHIJK', { title: '' });
    await waitFor(() => expect(app.prompt()).toBeNull(), { timeout: 2000 });
    expect(document.activeElement).toBe(app.container.querySelector('.player-bar .play-button'));
  });

  it('a stale offer cannot be confirmed once the player shows another video', async () => {
    const app = await openWithOffer(undefined, { roomReady: true });
    const confirm = app.button('Play this in PurpleWave');
    const before = { title: app.title(), loads: app.yt.loads.length, rpc: state.rpcCalls.length };
    app.playInPlayer(THIRD); // the player moved on before the tap, and no sample has run yet
    fireEvent.click(confirm);
    expect(app.prompt()).toBeNull();
    expect(app.title()).toBe(before.title);
    expect(app.yt.loads).toHaveLength(before.loads);
    await wait(600);
    expect(state.rpcCalls).toHaveLength(before.rpc);
  });

  it('when one offer is replaced by another, the old button is gone and confirming plays the newer video', async () => {
    const app = await openWithOffer({ title: 'First Offer' });
    const oldConfirm = app.button('Play this in PurpleWave');
    fireEvent.click(app.button('Dismiss'));
    app.playInPlayer(THIRD, { title: 'Second Offer' });
    await waitFor(() => expect(app.prompt()?.textContent).toContain('Second Offer'), { timeout: 3000 });
    expect(app.container.contains(oldConfirm)).toBe(false);
    expect(document.querySelectorAll('.iframe-candidate')).toHaveLength(1);
    const loads = app.yt.loads.length;
    const playerTime = app.player.getCurrentTime();
    fireEvent.click(app.button('Play this in PurpleWave'));
    const added = app.yt.loads.slice(loads);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ method: 'load', videoId: THIRD });
    expect(Math.abs(added[0].startSeconds - playerTime)).toBeLessThan(0.25);
    expect(app.title()).toBe('Second Offer');
  });

  it('moves clear of a dock the user has moved, and back to its usual place otherwise', async () => {
    // jsdom does not lay out: give the prompt its measured browser height (Playwright: 145px).
    const scrollHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight');
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get() { return this.classList.contains('iframe-candidate') ? 145 : 0; } });
    onTestFinished(() => { if (scrollHeight) Object.defineProperty(HTMLElement.prototype, 'scrollHeight', scrollHeight); else delete HTMLElement.prototype.scrollHeight; });
    const app = await openWithOffer();
    const shell = app.container.querySelector('.app-shell');
    expect(app.prompt().dataset.placement).toBe('usual');
    expect(app.prompt().style.cssText).toBe('');
    const placeDock = (placement, [left, top, right, bottom]) => act(() => {
      Object.entries({ left, top, right, bottom }).forEach(([side, value]) => shell.style.setProperty(`--pw-dock-box-${side}`, `${value}px`));
      shell.dataset.dockPlacement = placement;
    });
    // A moved dock over the usual (bottom-left) place: the prompt goes beside it.
    await placeDock('moved', [0, 380, 300, 640]);
    await waitFor(() => expect(app.prompt().dataset.placement).toBe('right-of-dock'));
    expect(parseFloat(app.prompt().style.left)).toBeGreaterThanOrEqual(312);
    expect(app.prompt().style.top).toBe('auto');
    // Both actions are still there and work.
    expect(app.button('Play this in PurpleWave')).toBeDefined();
    // A moved dock away from it: the usual place.
    await placeDock('moved', [700, 10, 1000, 260]);
    await waitFor(() => expect(app.prompt().dataset.placement).toBe('usual'));
    // A dock in its default place or hidden: always the usual CSS placement.
    await placeDock('moved', [0, 380, 300, 640]);
    await waitFor(() => expect(app.prompt().dataset.placement).toBe('right-of-dock'));
    await placeDock('default', [0, 380, 300, 640]);
    await waitFor(() => expect(app.prompt().dataset.placement).toBe('usual'));
    expect(app.prompt().style.cssText).toBe('');
    await placeDock('moved', [0, 380, 300, 640]);
    await placeDock('hidden', [0, 380, 300, 640]);
    await waitFor(() => expect(app.prompt().dataset.placement).toBe('usual'));
    fireEvent.click(app.button('Dismiss'));
    expect(app.prompt()).toBeNull();
  });

  it('in Personal Mode nothing is saved until the user confirms', async () => {
    state.mode = 'personal';
    const app = await open();
    await waitFor(() => expect(app.container.textContent).toContain('Personal playback'));
    app.appSongPlays();
    await wait(600);
    const writes = state.writes.length;
    app.playInPlayer(OTHER);
    await waitFor(() => expect(app.prompt()).not.toBeNull(), { timeout: 3000 });
    await wait(600);
    expect(state.writes.slice(writes).filter(w => ['pw_personal_playback', 'pw_listening_history', 'pw_favorites'].includes(w.table))).toEqual([]);
    expect(state.rpcCalls).toHaveLength(0);
    // Confirming saves Personal playback at the same position the player loads from; no room command.
    app.yt.base += 75;
    const loads = app.yt.loads.length;
    fireEvent.click(app.button('Play this in PurpleWave'));
    const start = app.yt.loads[loads].startSeconds;
    expect(start).toBeGreaterThan(75);
    await waitFor(() => expect(state.writes.some(w => w.table === 'pw_personal_playback')).toBe(true));
    const saved = state.writes.slice(writes).filter(w => w.table === 'pw_personal_playback');
    expect(saved).toHaveLength(1);
    expect(saved[0].payload).toMatchObject({ current_video_id: OTHER, playback_position: start, is_playing: true });
    await wait(600);
    expect(state.rpcCalls).toHaveLength(0);
  });
});
