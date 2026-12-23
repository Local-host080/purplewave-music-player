import { readFileSync } from 'node:fs';
import React from 'react';
import { render, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Phase 11: starting up, slow and lost connections, and the YouTube player's own failures. The mocked
// session is a Test_purplewave room member.
vi.stubEnv('VITE_SUPABASE_URL', 'https://txoezowtmrhrltnkzpsw.supabase.co');

const ROOM_SONG = 'YQHsXMglC9A';
const LIKED = ['likedsong_1', 'likedsong_2'];
const db = vi.hoisted(() => ({ mode: 'personal', room: null, handlers: {}, channels: [], reads: [], hold: {}, fail: {}, likes: [], youtubeOn: true, upserts: [], sessionHold: null }));

vi.mock('./supabaseClient', () => {
  const session = { user: { id: 'd7556f6b-5b54-4fb0-a1fa-358c7d611e3f' } };
  const answer = async table => {
    db.reads.push(table);
    await db.hold[table];
    if (db.fail[table]) return { data: null, error: { message: 'no connection' } };
    if (table === 'pw_provider_settings') return { data: ['jiosaavn', 'gaana', 'youtube'].map(provider_id => ({ provider_id, enabled: provider_id !== 'youtube' || db.youtubeOn })), error: null };
    if (table === 'pw_room') return { data: db.room, error: null };
    if (table === 'pw_user_preferences') return { data: { playback_mode: db.mode, share_activity: false }, error: null };
    if (table === 'pw_favorites') return { data: db.likes, error: null };
    return { data: [], error: null };
  };
  const from = table => {
    const query = new Proxy({}, { get: (_, key) => {
      if (key === 'then') { const result = answer(table); return result.then.bind(result); }
      if (key === 'upsert') return values => { db.upserts.push([table, values]); return Promise.resolve({ data: [], error: null }); };
      if (key === 'maybeSingle' || key === 'single') return () => answer(table);
      return () => query;
    } });
    return query;
  };
  const channel = name => { db.channels.push(name); const c = { on: (type, _f, handler) => { db.handlers[type] = handler; return c; }, subscribe: () => c, track: async () => {}, send: async () => {}, presenceState: () => ({}) }; return c; };
  return { supabase: {
    auth: { getSession: async () => { await db.sessionHold; return { data: { session } }; }, onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
    from, channel, removeChannel: () => {}, rpc: async () => ({ data: [], error: null }),
  } };
});
const { default: App } = await import('./App.jsx');

const STATES = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 };
let online;
beforeEach(() => {
  online = true;
  vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ items: [] }) })));
  db.likes = LIKED.map((video_id, i) => ({ video_id, title: `Liked song ${i + 1}`, artist: 'Some Artist', thumbnail: '' }));
});
afterEach(() => {
  cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); delete window.YT; delete window.onYouTubeIframeAPIReady;
  document.querySelectorAll('script').forEach(s => s.remove());
  Object.assign(db, { mode: 'personal', room: null, handlers: {}, channels: [], reads: [], hold: {}, fail: {}, likes: [], youtubeOn: true, upserts: [], sessionHold: null });
});

const settle = () => act(async () => { await new Promise(r => setTimeout(r, 0)); });
const pass = ms => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const reconnect = () => act(async () => { online = true; window.dispatchEvent(new Event('online')); });
const loader = () => document.querySelector('script[data-purplewave-youtube-api]');
const deferred = () => { let open; const promise = new Promise(r => { open = r; }); return { promise, open }; };

// YouTube's API with one simulated player at a time; ready: whether a new player reports itself ready.
function stubYouTube({ ready = true } = {}) {
  const yt = { ready, made: 0, destroyed: 0, calls: [], state: -1, time: 0, id: null };
  yt.report = state => act(() => { yt.state = state; yt.events.onStateChange({ data: state, target: yt.player }); });
  window.YT = { PlayerState: STATES, Player: function Player(_, { events }) {
    yt.made += 1; yt.events = events; yt.state = -1;
    const load = kind => ({ videoId, startSeconds }) => { yt.calls.push([kind, videoId, Math.round(startSeconds)]); Object.assign(yt, { id: videoId, time: startSeconds, state: kind === 'load' ? 3 : 5 }); };
    yt.player = { loadVideoById: load('load'), cueVideoById: load('cue'), playVideo: () => yt.calls.push(['play']), pauseVideo: () => yt.calls.push(['pause']), seekTo: s => { yt.calls.push(['seek', s]); yt.time = s; },
      getVideoData: () => ({ video_id: yt.id }), getCurrentTime: () => yt.time, getDuration: () => 300, getPlayerState: () => yt.state, setVolume() {}, destroy: () => { yt.destroyed += 1; } };
    if (yt.ready) queueMicrotask(() => act(() => events.onReady({ target: yt.player })));
    return yt.player;
  } };
  return yt;
}
async function open() {
  const { container: c } = render(<App />);
  await waitFor(() => expect(c.querySelector('.home-view')).not.toBeNull());
  return {
    message: () => c.querySelector('.youtube-player-message')?.textContent || '',
    bar: () => c.querySelector('.player-bar .play-button').getAttribute('aria-label'),
    title: () => c.querySelector('.player-bar .player-track strong').textContent,
    text: () => c.textContent,
    tap: name => fireEvent.click(c.querySelector(`[aria-label="Play ${name} by Some Artist"]`)),
    c,
  };
}
async function openPlaying() {
  const yt = stubYouTube();
  const app = await open();
  await waitFor(() => expect(yt.calls.length).toBeGreaterThan(0));
  await waitFor(() => expect(app.c.querySelector('[aria-label="Play Liked song 1 by Some Artist"]')).not.toBeNull());
  vi.useFakeTimers();
  app.tap('Liked song 1');
  yt.report(1);
  yt.time = 40;
  await pass(600);
  yt.calls.length = 0;
  return { app, yt };
}

describe('starting up', () => {
  it('a slow font server cannot hold back the page', () => {
    expect(readFileSync('src/styles.css', 'utf8')).not.toMatch(/@import\s+url\(['"]?https?:/);
    const link = readFileSync('index.html', 'utf8').split('\n').find(line => line.includes('fonts.googleapis.com'));
    expect(link).toContain('media="print"');
    expect(link).toContain("onload=\"this.media='all'\"");
  });

  it('the page end is not shown under the loading placeholder, so it does not jump', async () => {
    const likes = deferred();
    db.hold.pw_favorites = likes.promise;
    const app = await open();
    await settle();
    expect(app.c.querySelector('footer')).toBeNull();
    likes.open();
    await waitFor(() => expect(app.c.querySelector('footer')).not.toBeNull());
  });

  it('a song tapped before the provider switches are known plays once they are', async () => {
    const yt = stubYouTube();
    const switches = deferred();
    db.hold.pw_provider_settings = switches.promise;
    const app = await open();
    await waitFor(() => expect(app.c.querySelector('[aria-label="Play Liked song 1 by Some Artist"]')).not.toBeNull());
    app.tap('Liked song 1');
    await settle();
    expect(app.text()).not.toContain('could not be loaded');
    expect(yt.calls.some(c => c[0] === 'load')).toBe(false);
    switches.open();
    await waitFor(() => expect(yt.calls).toContainEqual(['load', LIKED[0], 0]));
  });

  it('but never while an Admin has YouTube switched off', async () => {
    const yt = stubYouTube();
    db.youtubeOn = false;
    const switches = deferred();
    db.hold.pw_provider_settings = switches.promise;
    const app = await open();
    await waitFor(() => expect(app.c.querySelector('[aria-label="Play Liked song 1 by Some Artist"]')).not.toBeNull());
    app.tap('Liked song 1');
    switches.open();
    await waitFor(() => expect(app.text()).toContain('an Admin has turned off YouTube'));
    expect(yt.calls.some(c => c[0] === 'load')).toBe(false);
  });
});

describe('Personal Mode and the shared room', () => {
  const room = () => { db.room = { id: 'purplewave-testers', current_video_id: ROOM_SONG, playback_position: 20, is_playing: true, command_seq: 5, command_id: 'c5', command_by: 'other', command_type: 'track', updated_at: new Date().toISOString() }; };

  it('a Personal Mode account never opens the room or plays its song while its settings load', async () => {
    room();
    const yt = stubYouTube();
    const prefs = deferred();
    db.hold.pw_user_preferences = prefs.promise;
    const app = await open();
    await settle(); await settle();
    expect(db.reads).not.toContain('pw_room');
    prefs.open();
    await waitFor(() => expect(app.c.querySelector('footer')).not.toBeNull());
    await waitFor(() => expect(yt.calls.length).toBeGreaterThan(0));
    expect(db.reads).not.toContain('pw_room');
    expect(db.channels.filter(name => !name.startsWith('pw-presence:'))).toEqual([]);
    expect(yt.calls.some(c => c[1] === ROOM_SONG)).toBe(false);
  });

  it('Together Mode opens the room as soon as the mode is known, not after everything else', async () => {
    room();
    db.mode = 'together';
    db.hold.pw_favorites = new Promise(() => {});
    const yt = stubYouTube();
    await open();
    await waitFor(() => expect(db.channels).toContain('pw-presence:purplewave-testers'));
    await waitFor(() => expect(yt.calls.some(c => c[0] === 'load' && c[1] === ROOM_SONG)).toBe(true));
  });

  it('a returning device knows its mode at once: Together joins without waiting, Personal stays out', async () => {
    room();
    for (const mode of ['together', 'personal']) {
      db.mode = mode;
      stubYouTube();
      const first = await open();
      await waitFor(() => expect(first.c.querySelector('footer')).not.toBeNull());
      act(() => { window.dispatchEvent(new Event('pagehide')); });
      cleanup();
      Object.assign(db, { channels: [], reads: [], hold: { pw_user_preferences: new Promise(() => {}) } });
      await open();
      if (mode === 'together') await waitFor(() => expect(db.channels).toContain('pw-presence:purplewave-testers'));
      else { await settle(); await settle(); expect([db.channels.filter(name => !name.startsWith('pw-presence:')), db.reads.includes('pw_room')]).toEqual([[], false]); }
      cleanup();
      db.hold = {};
    }
  });
});

describe('the YouTube player failing to load', () => {
  // What YouTube's loader does: mark itself as loading and add the second script.
  const runLoader = () => act(() => { window.YT = { loading: 1 }; const s = document.createElement('script'); s.id = 'www-widgetapi-script'; document.head.append(s); loader().dispatchEvent(new Event('load')); });

  it('says so when its second script fails, and starts clean when the connection returns', async () => {
    const app = await open();
    await waitFor(() => expect(loader()).not.toBeNull());
    runLoader();
    act(() => { document.getElementById('www-widgetapi-script').dispatchEvent(new Event('error')); });
    expect(app.message()).toMatch(/could not load/i);
    expect(window.YT).toBeUndefined(); // or YouTube's loader would do nothing the second time
    expect(document.getElementById('www-widgetapi-script')).toBeNull();
    await reconnect();
    expect(loader()).not.toBeNull();
    const yt = stubYouTube();
    act(() => window.onYouTubeIframeAPIReady());
    await waitFor(() => expect(app.message()).toBe(''));
    expect(yt.made).toBe(1);
  });

  it('gives up on a script that hangs, and tries again by itself', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const app = await open();
    await waitFor(() => expect(loader()).not.toBeNull());
    runLoader();
    await pass(21000);
    expect(app.message()).toMatch(/could not load/i);
    expect(loader()).toBeNull();
    await pass(15000);
    expect(loader()).not.toBeNull();
  });

  it('a player that never gets ready is reported, and replaced when the connection returns', async () => {
    const yt = stubYouTube({ ready: false });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const app = await open();
    await waitFor(() => expect(yt.made).toBe(1));
    await pass(21000);
    expect(yt.made).toBe(1);
    expect(app.message()).toMatch(/could not load/i);
    yt.ready = true;
    await reconnect();
    await pass(10);
    expect([yt.made, yt.destroyed]).toEqual([2, 1]);
    expect(app.message()).toBe('');
    await reconnect();
    expect(yt.made).toBe(2); // a working player is left alone
  });

  it('a song tapped before the player is ready says it is loading, then starts', async () => {
    const yt = stubYouTube({ ready: false });
    const app = await open();
    await waitFor(() => expect(app.c.querySelector('[aria-label="Play Liked song 1 by Some Artist"]')).not.toBeNull());
    await waitFor(() => expect(yt.made).toBe(1));
    app.tap('Liked song 1');
    expect(app.message()).toBe('Loading the YouTube player…');
    expect(app.bar()).toBe('Pause');
    act(() => yt.events.onReady({ target: yt.player }));
    expect(yt.calls).toContainEqual(['load', LIKED[0], 0]);
  });
});

describe('a slow or lost connection while playing', () => {
  it('a song still buffering does not ask for a tap; a blocked one does', async () => {
    const { app, yt } = await openPlaying();
    app.tap('Liked song 2');
    await pass(5000);
    expect(app.message()).toBe('');
    expect(app.bar()).toBe('Pause');
    yt.state = -1;
    await pass(2000);
    expect(app.message()).toContain('Tap to play');
  });

  it('a song stuck after the connection returns is loaded again where it stopped', async () => {
    const { yt } = await openPlaying();
    yt.state = 3;
    await reconnect();
    await pass(1000);
    expect(yt.calls).toEqual([]); // first a chance to carry on by itself
    await pass(1500);
    expect(yt.calls).toEqual([['load', LIKED[0], 40]]);
  });

  it('a song that carries on, or was paused meanwhile, is left alone', async () => {
    const { app, yt } = await openPlaying();
    yt.state = 3;
    await reconnect();
    yt.time = 41.5; yt.state = 1;
    await pass(3000);
    expect(yt.calls).toEqual([]);
    yt.state = 3;
    await reconnect();
    fireEvent.click(app.c.querySelector('.player-bar .play-button'));
    await pass(3000);
    expect(yt.calls.filter(c => c[0] === 'load')).toEqual([]);
  });

  it('what could not be loaded without a connection loads when it is back', async () => {
    db.fail = { pw_favorites: true, pw_personal_playlists: true };
    const app = await open();
    await waitFor(() => expect(app.text()).toContain('could not be loaded'));
    db.fail = {};
    await reconnect();
    await waitFor(() => expect(app.text()).not.toContain('could not be loaded'));
    expect(app.text()).toContain('Liked song 1');
    expect(db.reads.filter(t => t === 'pw_personal_playlists')).toHaveLength(2);
  });
});

describe('pausing, keys and coming back to the tab', () => {
  it('Personal Mode: a pause made in the YouTube player shows Play, and one tap resumes', async () => {
    const { app, yt } = await openPlaying();
    yt.report(2);
    expect(app.bar()).toBe('Pause'); // a single event can be a late one for the song before
    await pass(1600);
    expect(app.bar()).toBe('Play');
    fireEvent.click(app.c.querySelector('.player-bar .play-button'));
    expect(yt.calls.at(-1)).toEqual(['play']);
  });

  it('a short pause between two songs does not stop the next one', async () => {
    const { app, yt } = await openPlaying();
    yt.report(2);
    await pass(600);
    yt.report(1);
    await pass(3000);
    expect(app.bar()).toBe('Pause');
  });

  it('browser shortcuts with the arrow keys do not change the song', async () => {
    const { app } = await openPlaying();
    for (const modifier of ['altKey', 'ctrlKey', 'metaKey']) for (const code of ['ArrowLeft', 'ArrowRight']) fireEvent.keyDown(document.body, { code, [modifier]: true });
    await pass(100);
    expect(app.title()).toBe('Liked song 1');
    fireEvent.keyDown(document.body, { code: 'ArrowRight' });
    await pass(100);
    expect(app.title()).not.toBe('Liked song 1');
  });

  it('coming back to the tab loads the playlists once, though the browser sends two events', async () => {
    await open();
    await waitFor(() => expect(db.reads).toContain('pw_personal_playlists'));
    await settle();
    db.reads.length = 0;
    act(() => { document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('focus')); });
    await settle();
    expect(db.reads.filter(t => t === 'pw_personal_playlists')).toHaveLength(1);
  });
});

describe('someone already signed in', () => {
  const page = () => { document.body.innerHTML = readFileSync('index.html', 'utf8').match(/<div id="root">.*<\/div>/)[0]; return document.getElementById('root'); };

  it('never sees the sign-in form while the saved sign-in is looked up, only the loading mark', async () => {
    const lookup = deferred();
    db.sessionHold = lookup.promise;
    const { container: c } = render(<App />);
    await settle();
    expect(c.querySelector('.login-form')).toBeNull();
    // The app starts with the very mark the page already shows, so nothing changes on screen.
    expect(c.firstChild.className).toBe(page().firstChild.className);
    expect(c.querySelectorAll('.login-brand-mark svg > *').length).toBe(page().querySelectorAll('.login-brand-mark svg > *').length);
    lookup.open();
    await waitFor(() => expect(c.querySelector('.home-view')).not.toBeNull());
  });

  it('can still sign in when the lookup hangs without a connection', async () => {
    vi.useFakeTimers();
    db.sessionHold = new Promise(() => {});
    const { container: c } = render(<App />);
    await pass(7000);
    expect(c.querySelector('.login-form')).toBeNull();
    await pass(1500);
    expect(c.querySelector('.login-form')).not.toBeNull();
  });
});
