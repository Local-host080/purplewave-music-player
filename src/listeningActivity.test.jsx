import React from 'react';
import { render, fireEvent, cleanup, act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Phase 12: sharing listening activity with the room partner over the room's private presence channel. The
// channel here records what this account sends; the partner's side is given as Realtime would report it.
vi.stubEnv('VITE_SUPABASE_URL', 'https://txoezowtmrhrltnkzpsw.supabase.co');
const OWNER = '221500ab-9ba4-494b-8de0-77fbdd19d1c0', PARTNER = 'c90f60e2-fd86-4f6c-93cc-d2d7ec31f8c1'; // purplewave-private
const TESTER = 'd7556f6b-5b54-4fb0-a1fa-358c7d611e3f', TESTER_PARTNER = '98f1aa6d-ff4e-40c0-871d-a602233029df'; // purplewave-testers
const OUTSIDER = '3b1d6f0e-7a2c-4c55-9a51-2f0f4b7d9e10';
const SONGS = [{ video_id: 'likedsong_1', title: 'Liked song 1' }, { video_id: 'likedsong_2', title: 'Liked song 2' }];
const song = i => ({ id: SONGS[i].video_id, title: SONGS[i].title, artist: 'Some Artist' });

const env = vi.hoisted(() => ({ server: {}, session: null, listeners: [], mode: 'personal', channels: [], asked: 0, hold: null, updateHold: null, offline: false, column: true, likes: [] }));
vi.mock('./supabaseClient', () => {
  const from = table => {
    const answer = async () => {
      if (table === 'pw_provider_settings') return { data: [{ provider_id: 'youtube', enabled: true }], error: null };
      if (table === 'pw_user_preferences') return { data: { playback_mode: env.mode, share_activity: env.column }, error: null };
      if (table === 'pw_favorites') return { data: env.likes, error: null };
      return { data: ['pw_room'].includes(table) ? null : [], error: null };
    };
    const q = new Proxy({}, { get: (_, key) => {
      if (key === 'then') { const r = answer(); return r.then.bind(r); }
      if (key === 'maybeSingle' || key === 'single') return answer;
      return () => q;
    } });
    return q;
  };
  const channel = (name, opts) => {
    const ch = { name, opts, handlers: {}, sent: [], state: {}, removed: false,
      on(type, filter, handler) { if (type === 'presence') ch.handlers[filter.event] = handler; return ch; },
      subscribe(cb) { ch.status = cb; return ch; },
      track: async meta => { ch.sent.push(meta); }, untrack: async () => { ch.sent.push(null); }, send: async () => {}, presenceState: () => ch.state };
    env.channels.push(ch);
    return ch;
  };
  const failed = { data: { user: null }, error: { message: 'Failed to fetch' } };
  return { supabase: {
    auth: {
      getSession: async () => ({ data: { session: env.session } }),
      onAuthStateChange: cb => { env.listeners.push(cb); return { data: { subscription: { unsubscribe() { env.listeners = env.listeners.filter(l => l !== cb); } } } }; },
      signOut: async () => { env.session = null; env.listeners.forEach(cb => cb('SIGNED_OUT', null)); return {}; },
      // The server's copy of the account, which another device may have changed.
      getUser: async () => { env.asked += 1; const id = env.session.user.id; await env.hold; return env.offline ? failed : { data: { user: { id, user_metadata: { ...env.server[id] } } }, error: null }; },
      updateUser: async ({ data }) => {
        const id = env.session.user.id;
        await env.updateHold;
        if (env.offline) return failed;
        Object.assign(env.server[id] ||= {}, data);
        if (env.session?.user.id === id) { env.session = { user: { id, user_metadata: { ...env.server[id] } } }; env.listeners.forEach(cb => cb('USER_UPDATED', env.session)); }
        return { data: {}, error: null };
      },
    },
    from, channel, removeChannel: ch => { ch.removed = true; }, rpc: async () => ({ data: null, error: null }),
  } };
});
const { default: App } = await import('./App.jsx');

let yt;
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ items: [] }) })));
  env.likes = SONGS.map(s => ({ ...s, artist: 'Some Artist', thumbnail: '' }));
  yt = { state: -1 };
  window.YT = { PlayerState: { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 }, Player: function Player(_, { events }) {
    const load = state => ({ videoId }) => { yt.id = videoId; yt.state = yt.blocked ? -1 : state; };
    const player = { loadVideoById: load(1), cueVideoById: load(5), playVideo() { if (!yt.blocked) yt.state = 1; }, pauseVideo() { yt.state = 2; }, seekTo() {}, getVideoData: () => ({ video_id: yt.id }),
      getCurrentTime: () => 5, getDuration: () => 200, getPlayerState: () => yt.state, setVolume() {}, destroy() {} };
    setTimeout(() => act(() => events.onReady({ target: player })), 0);
    return player;
  } };
});
afterEach(() => {
  cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); delete window.YT;
  Object.assign(env, { server: {}, session: null, listeners: [], mode: 'personal', channels: [], asked: 0, hold: null, updateHold: null, offline: false, column: true });
});

const pass = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const deferred = () => { let open; const promise = new Promise(r => { open = r; }); return { promise, open }; };
const signedIn = (id, meta) => { env.server[id] = { display_name: 'Asha', ...meta }; return { user: { id, user_metadata: { ...env.server[id] } } }; };
const channel = () => env.channels.filter(ch => ch.name.startsWith('pw-presence:') && !ch.removed).at(-1);
const visible = () => channel()?.sent.at(-1) ?? null; // what the partner sees of this account now
const joined = async () => { await act(async () => { channel().status('SUBSCRIBED'); }); await pass(); };
async function open(id, meta) {
  env.session = signedIn(id, meta);
  const { container: c } = render(<App />);
  await pass(10); await pass(10);
  if (channel()) await joined();
  const button = text => [...c.querySelectorAll('button')].find(b => b.textContent.trim() === text);
  return { c, button,
    row: () => c.querySelector('.partner-activity')?.textContent ?? null,
    toggle: () => { if (!c.querySelector('.pw-settings-panel')) fireEvent.click(button('Settings')); return c.querySelector('[aria-label="Share listening activity"]'); },
    play: async i => { fireEvent.click(c.querySelector(`[aria-label="Play ${SONGS[i].title} by Some Artist"]`)); await pass(600); await pass(10); },
    playPause: () => fireEvent.click(c.querySelector('.player-bar .play-button')) };
}
async function partner(state) { channel().state = state; await act(async () => { channel().handlers.sync(); }); }
async function switchTo(session) { await act(async () => { env.session = session; env.listeners.forEach(cb => cb(session ? 'SIGNED_IN' : 'SIGNED_OUT', session)); }); await pass(10); await pass(10); }
const shared = (i, extra = {}) => ({ name: 'Asha', personal: true, sharing: true, ...(i !== null && { song: song(i) }), ...extra });

describe('what this account sends', () => {
  it('nothing by default, although the old column says true', async () => {
    const app = await open(OWNER);
    await app.play(0);
    expect(channel().sent).toEqual([]);
    expect(env.asked).toBe(0);
    expect(app.toggle().getAttribute('aria-checked')).toBe('false');
  });

  it('Together Mode is not permission: only the name, as before', async () => {
    env.mode = 'together';
    const app = await open(OWNER);
    await app.play(0);
    expect(new Set(channel().sent.map(m => JSON.stringify(m)))).toEqual(new Set(['{"name":"Asha"}']));
  });

  it('switched on while a song plays: the song, and nothing more than its id, title and artist', async () => {
    const app = await open(OWNER);
    await app.play(0);
    fireEvent.click(app.toggle());
    await pass(10); await pass(10);
    expect(env.server[OWNER].share_activity).toBe(true);
    expect(visible()).toEqual(shared(0));
    await app.play(1);
    expect(visible()).toEqual(shared(1));
    expect(channel().sent.at(-2)).toEqual(shared(0)); // no gap between songs
  });

  it('is not saved, or shown as on, when switching on fails', async () => {
    const app = await open(OWNER);
    await app.play(0);
    env.offline = true;
    fireEvent.click(app.toggle());
    await pass(10);
    expect(app.toggle().getAttribute('aria-checked')).toBe('false');
    expect(channel().sent).toEqual([]);
  });

  it('switched off while a song plays: withdrawn at once, before the choice is saved', async () => {
    const app = await open(OWNER, { share_activity: true });
    await app.play(0);
    expect(visible()).toEqual(shared(0));
    const gate = deferred();
    env.updateHold = gate.promise;
    fireEvent.click(app.toggle());
    await pass();
    expect(visible()).toBeNull();
    gate.open();
    await pass(10);
    expect(env.server[OWNER].share_activity).toBe(false);
    await app.play(1);
    expect(visible()).toBeNull();
  });

  it('switched off without a connection: stays off here and is saved when the connection returns', async () => {
    const app = await open(OWNER, { share_activity: true });
    await app.play(0);
    env.offline = true;
    fireEvent.click(app.toggle());
    await pass(10);
    expect(app.toggle().getAttribute('aria-checked')).toBe('false');
    expect(env.server[OWNER].share_activity).toBe(true);
    env.offline = false;
    await app.play(1);
    expect(visible()).toBeNull();
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await pass(10);
    expect(env.server[OWNER].share_activity).toBe(false);
  });

  it('switched off without a connection, then closed and opened again: still off, and saved then', async () => {
    const first = await open(OWNER, { share_activity: true });
    env.offline = true;
    fireEvent.click(first.toggle());
    await pass(10);
    cleanup();
    Object.assign(env, { listeners: [], channels: [] });
    const app = await open(OWNER, { share_activity: true }); // the account still says on
    await app.play(0);
    expect(channel().sent).toEqual([]);
    expect(app.toggle().getAttribute('aria-checked')).toBe('false');
    env.offline = false;
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await pass(10);
    expect(env.server[OWNER].share_activity).toBe(false);
    expect(localStorage.getItem(`pw-sharing-off:${OWNER}`)).toBeNull();
    fireEvent.click(app.toggle()); // and it can be switched on again
    await pass(10); await pass(10);
    expect(visible()).toEqual(shared(0));
  });

  it('switched off on another device: the next song is not sent, and this device shows it as off', async () => {
    const app = await open(OWNER, { share_activity: true });
    await app.play(0);
    env.server[OWNER].share_activity = false;
    await app.play(1);
    expect(visible()).toBeNull();
    expect(app.toggle().getAttribute('aria-checked')).toBe('false');
  });

  it('no answer from the server: the last song is withdrawn and the new one not sent', async () => {
    const app = await open(OWNER, { share_activity: true });
    await app.play(0);
    env.hold = new Promise(() => {});
    await app.play(1);
    await pass(5000);
    expect(visible()).toBeNull();
    expect(channel().sent.some(m => m?.song?.id === SONGS[1].video_id)).toBe(false);
  });

  it('a late answer does not bring back a song that was paused or switched off meanwhile', async () => {
    for (const stop of [app => app.playPause(), app => fireEvent.click(app.toggle())]) {
      const app = await open(OWNER, { share_activity: true });
      const gate = deferred();
      env.hold = gate.promise;
      await app.play(0);
      stop(app);
      await pass(10);
      gate.open();
      await pass(10);
      expect(channel().sent.some(m => m?.song)).toBe(false);
      cleanup(); localStorage.clear();
      Object.assign(env, { hold: null, listeners: [], channels: [] });
    }
  });

  it('pausing clears the song at once, and playing again brings it back', async () => {
    const app = await open(OWNER, { share_activity: true });
    await app.play(0);
    const asked = env.asked;
    app.playPause();
    await pass();
    expect(visible()).toEqual(shared(null));
    expect(env.asked).toBe(asked);
    app.playPause();
    await pass(600); await pass(10);
    expect(visible()).toEqual(shared(0));
  });

  it('a song that is blocked, or has stalled for a few seconds, is not being listened to', async () => {
    const app = await open(OWNER, { share_activity: true });
    yt.blocked = true;
    await app.play(0);
    await pass(3000);
    expect(channel().sent.some(m => m?.song)).toBe(false);
    yt.blocked = false; yt.state = 1;
    await app.play(1);
    expect(visible()).toEqual(shared(1));
    yt.state = 3; // buffering
    await pass(1500);
    expect(visible()).toEqual(shared(1));
    await pass(2500);
    expect(visible()).toEqual(shared(null));
  });

  it('signing out leaves the channel', async () => {
    const app = await open(OWNER, { share_activity: true });
    await app.play(0);
    const ch = channel();
    fireEvent.click(app.button('Sign Out'));
    await pass(10);
    expect(ch.removed).toBe(true);
    expect(channel()).toBeUndefined();
  });

  it('the next account sends nothing of the last one, and its own choice counts', async () => {
    const app = await open(OWNER, { share_activity: true });
    await app.play(0);
    const old = channel();
    const before = old.sent.length;
    await switchTo(signedIn(PARTNER, { display_name: 'Ravi' }));
    expect(old.removed).toBe(true);
    await joined();
    await pass(4000);
    expect(channel().opts.config.presence.key).toBe(PARTNER);
    expect(channel().sent).toEqual([]);
    expect(old.sent.length).toBe(before);
    expect(app.toggle().getAttribute('aria-checked')).toBe('false');
  });

  it('a choice still being saved when the account changes does not touch the next account', async () => {
    const app = await open(OWNER);
    const gate = deferred();
    env.updateHold = gate.promise;
    fireEvent.click(app.toggle());
    await switchTo(signedIn(PARTNER));
    gate.open();
    await pass(10);
    expect(app.toggle().getAttribute('aria-checked')).toBe('false');
    expect(env.server[PARTNER].share_activity).toBeUndefined();
  });

  it('after a reconnect the song is checked and sent again; a channel the server closed is opened again', async () => {
    const app = await open(OWNER, { share_activity: true });
    await app.play(0);
    const first = channel();
    const asked = env.asked;
    await act(async () => { first.status('CHANNEL_ERROR'); });
    const sent = first.sent.length;
    await joined();
    expect([first.sent.length > sent, visible(), env.asked]).toEqual([true, shared(0), asked + 1]);
    await act(async () => { first.status('CLOSED'); });
    await pass(5000);
    expect(channel()).not.toBe(first);
    await joined(); await pass(10);
    expect(visible()).toEqual(shared(0));
  });

  it('Together Mode with sharing on: the name and the song on one entry, and Personal Mode marks itself', async () => {
    env.mode = 'together';
    const app = await open(OWNER, { share_activity: true });
    await app.play(0);
    expect(visible()).toEqual({ name: 'Asha', sharing: true, song: song(0) });
    app.toggle();
    fireEvent.click(app.button('Personal'));
    await pass(10); await pass(10);
    expect(visible()).toMatchObject({ personal: true, sharing: true });
  });

  it('without a room partner there is nobody to share with, so it cannot be switched on', async () => {
    const app = await open(OUTSIDER, { share_activity: true });
    await app.play(0);
    expect(env.channels).toEqual([]);
    expect(app.toggle().disabled).toBe(true);
    expect(app.toggle().getAttribute('aria-checked')).toBe('false');
    expect(app.row()).toBeNull();
  });
});

describe('what this account sees', () => {
  const NAME = '(Cuttu|Meghudii)';
  it('the partner\'s song, that they are not listening, or that there is nothing to show', async () => {
    const app = await open(OWNER);
    expect(app.row()).toMatch(new RegExp(`^Nothing to show. If ${NAME} shares`));
    await partner({ [PARTNER]: [shared(0)] });
    expect(app.row()).toMatch(new RegExp(`^${NAME} is listening toLiked song 1Some Artist$`));
    expect(app.c.querySelector('.home-greeting h1').textContent).not.toContain('&'); // sharing is not listening together
    await partner({ [PARTNER]: [shared(null)] });
    expect(app.row()).toMatch(new RegExp(`^${NAME} is not listening right now$`));
    await partner({});
    expect(app.row()).toMatch(/^Nothing to show/);
  });

  it('a partner who only is in Together Mode shares nothing', async () => {
    env.mode = 'together';
    const app = await open(OWNER);
    await partner({ [PARTNER]: [{ name: 'Ravi' }] });
    expect(app.c.querySelector('.home-greeting h1').textContent).toContain('&');
    expect(app.row()).toMatch(/^Nothing to show/);
  });

  it('nobody but the room partner: not the other room, an outsider, or itself', async () => {
    const app = await open(TESTER);
    expect([channel().name, channel().opts.config.private]).toEqual(['pw-presence:purplewave-testers', true]);
    await partner({ [OWNER]: [shared(0)], [OUTSIDER]: [shared(0)], [TESTER]: [shared(0)] });
    expect(app.row()).toMatch(/^Nothing to show/);
    await partner({ [TESTER_PARTNER]: [shared(1, { name: 'Kiran' })] });
    expect(app.row()).toBe('Kiran is listening toLiked song 2Some Artist');
  });

  it('is cleared when this device loses the channel, and late events change nothing', async () => {
    const app = await open(OWNER);
    for (const status of ['CHANNEL_ERROR', 'TIMED_OUT', 'CLOSED']) {
      await joined();
      await partner({ [PARTNER]: [shared(0)] });
      await act(async () => { channel().status(status); });
      expect(app.row()).toMatch(/^Nothing to show/);
    }
    await joined();
    await partner({ [PARTNER]: [shared(0)] });
    const old = channel();
    await switchTo(signedIn(TESTER));
    expect(app.row()).toMatch(/^Nothing to show/);
    await act(async () => { old.handlers.sync(); old.status('SUBSCRIBED'); });
    expect(app.row()).toMatch(/^Nothing to show/);
    expect(localStorage.getItem(`pw-app-state:${OWNER}`) || '').not.toContain('listening');
  });
});
