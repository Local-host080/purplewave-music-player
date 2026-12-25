import React from 'react';
import { render, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isAllowedRoomUser } from './roomAuthorization.js';

// Two accounts on one browser must never see each other's personal state: history, queue, current
// song, recovery snapshot or favourites. The mock emulates owner-only RLS on the personal tables, so
// anything of User A's that User B sees can only have come from this browser.
const TEST_URL = 'https://txoezowtmrhrltnkzpsw.supabase.co';
const USER_A = '3b1d6f0e-7a2c-4c55-9a51-2f0f4b7d9e10';
const USER_B = '5c2e7a1f-8b3d-4d66-8b62-3a1f5c8e0f21';
const ROOM_USER = 'd7556f6b-5b54-4fb0-a1fa-358c7d611e3f'; // a Test_purplewave room member
const EMAILS = { 'a@test.local': USER_A, 'b@test.local': USER_B, 'room@test.local': ROOM_USER };
const OWNER_ONLY = ['pw_favorites', 'pw_user_preferences', 'pw_listening_history', 'pw_personal_playback'];

const A_SECRET = { id: 'aSecret0001', title: 'A Secret Song', artist: 'A Artist' };
const A_QUEUED = { id: 'aQueued0001', title: 'A Queued Song', artist: 'A Artist' };
const B_OWN = { id: 'bOwnSong001', title: 'B Own Song', artist: 'B Artist' };
const A_TITLES = [A_SECRET.title, A_QUEUED.title];

const env = vi.hoisted(() => ({ session: null, listeners: [], db: {}, gate: null, room: null, roomHandler: null, seq: 10, offline: false, signOuts: [] }));

vi.mock('./supabaseClient', () => {
  const uid = () => env.session?.user?.id || null;
  const from = (table) => {
    if (table === 'pw_provider_settings') return { select: async () => ({ data: [{ provider_id: 'youtube', enabled: true }], error: null }) };
    const rows = () => (env.db[table] ||= []);
    const entry = { op: 'select', filters: [], payload: null };
    const keyFor = { pw_favorites: ['user_id', 'video_id'], pw_user_preferences: ['user_id'], pw_personal_playback: ['user_id'] };
    const run = () => {
      const match = r => entry.filters.every(([k, v]) => r[k] === v);
      const rls = r => !OWNER_ONLY.includes(table) || r.user_id === uid();
      if (entry.op === 'upsert' || entry.op === 'insert') {
        const items = [].concat(entry.payload);
        if (OWNER_ONLY.includes(table) && items.some(i => i.user_id !== uid())) return { data: null, error: { message: 'RLS: not your row' } };
        for (const item of items) {
          const keys = keyFor[table] || ['user_id'];
          const old = entry.op === 'upsert' && rows().find(r => keys.every(k => r[k] === item[k]));
          old ? Object.assign(old, item) : rows().push({ ...item });
        }
        return { data: [], error: null };
      }
      if (entry.op === 'delete') { env.db[table] = rows().filter(r => !(match(r) && rls(r))); return { data: [], error: null }; }
      if (table === 'pw_room') return { data: env.room && isAllowedRoomUser(uid(), TEST_URL) ? [env.room] : [], error: null };
      return { data: rows().filter(r => match(r) && rls(r)), error: null };
    };
    // A gated account's favourites and history stay loading until the test releases them.
    const settle = () => {
      const gated = env.gate && env.gate.userId === uid() && ['pw_favorites', 'pw_listening_history'].includes(table);
      return gated ? env.gate.promise.then(run) : Promise.resolve(run());
    };
    const q = {
      select: () => q, order: () => q, limit: () => q,
      eq: (k, v) => { entry.filters.push([k, v]); return q; },
      upsert: (p) => { entry.op = 'upsert'; entry.payload = p; return q; },
      insert: (p) => { entry.op = 'insert'; entry.payload = p; return q; },
      delete: () => { entry.op = 'delete'; return q; },
      update: () => q,
      maybeSingle: async () => { const r = await settle(); return { data: r.data?.[0] || null, error: r.error || null }; },
      single: async () => { const r = await settle(); return { data: r.data?.[0] || null, error: r.error || null }; },
      then: (resolve, reject) => settle().then(resolve, reject),
    };
    return q;
  };
  const channel = () => {
    const ch = {
      on: (type, _filter, handler) => { if (type === 'postgres_changes') env.roomHandler = handler; return ch; },
      subscribe: () => ch,
    };
    return ch;
  };
  const emit = (event) => env.listeners.forEach(cb => cb(event, env.session));
  return { supabase: {
    auth: {
      getSession: async () => ({ data: { session: env.session } }),
      onAuthStateChange: (cb) => { env.listeners.push(cb); return { data: { subscription: { unsubscribe() { env.listeners = env.listeners.filter(l => l !== cb); } } } }; },
      signInWithPassword: async ({ email }) => { env.session = { user: { id: EMAILS[email], email } }; emit('SIGNED_IN'); return { error: null }; },
      // As supabase-js does: signing out everywhere needs the server, and without it the session stays. Signing
      // out of this device removes the session first, whatever the server says.
      signOut: async ({ scope = 'global' } = {}) => {
        env.signOuts.push(scope);
        const error = env.offline ? { name: 'AuthRetryableFetchError', message: 'Failed to fetch' } : null;
        if (error && scope !== 'local') return { error };
        env.session = null; emit('SIGNED_OUT');
        return { error };
      },
    },
    from, channel, removeChannel: () => {},
    rpc: async (name, args) => {
      if (name !== 'pw_publish_room_command') return { data: null, error: null };
      env.seq += 1;
      env.room = { ...env.room, current_video_id: args.p_video_id, is_playing: args.p_is_playing, playback_position: args.p_position, command_seq: env.seq, command_id: args.p_command_id, command_by: env.session.user.id, updated_at: new Date().toISOString() };
      return { data: env.room, error: null };
    },
  } };
});

vi.stubEnv('VITE_SUPABASE_URL', TEST_URL);
const { default: App } = await import('./App.jsx');

afterEach(() => {
  cleanup(); vi.unstubAllGlobals(); delete window.YT; localStorage.clear();
  Object.assign(env, { session: null, listeners: [], db: {}, gate: null, room: null, roomHandler: null, seq: 10, offline: false, signOuts: [] });
});

const settle = (ms = 20) => act(async () => { await new Promise(r => setTimeout(r, ms)); });
const favourite = (userId, t) => ({ user_id: userId, video_id: t.id, title: t.title, artist: t.artist, thumbnail: null, created_at: new Date().toISOString() });
const historyRow = (userId, t) => ({ user_id: userId, video_id: t.id, title: t.title, artist: t.artist, thumbnail: null, played_at: new Date().toISOString() });

// Each new YouTube player (one per signed-in session) gets onReady, as the real IFrame API sends.
let players = [];
function mount() {
  players = [];
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ items: [] }) })));
  window.YT = { PlayerState: { ENDED: 0, PLAYING: 1, PAUSED: 2, CUED: 5 }, Player: function Player(_, o) {
    const player = { loadVideoById() {}, cueVideoById() {}, getVideoData: () => ({}), getCurrentTime: () => 30, getDuration: () => 200,
      getPlayerState: () => 1, playVideo() {}, pauseVideo() {}, seekTo() {}, setVolume() {}, destroy() {} };
    players.push({ player, events: o.events });
    return player;
  } };
  const view = render(<App />);
  const c = view.container;
  const button = text => [...c.querySelectorAll('button')].find(b => b.textContent.trim() === text);
  const nav = label => fireEvent.click([...c.querySelectorAll('.sidebar .nav-link')].find(b => b.textContent.trim() === label));
  const rows = () => [...c.querySelectorAll('.track-row .track-name strong')].map(n => n.textContent);
  const nowPlaying = () => c.querySelector('.player-bar .player-track strong')?.textContent;
  const queueTitles = () => {
    if (!c.querySelector('.queue-panel')) fireEvent.click(c.querySelector('.player-bar [aria-label="Queue"]'));
    const titles = [...c.querySelectorAll('.queue-entry .queue-item span')].map(n => n.firstChild.textContent);
    fireEvent.click(c.querySelector('.player-bar [aria-label="Queue"]'));
    return titles;
  };
  return { ...view, c, button, nav, rows, nowPlaying, queueTitles, text: () => document.body.textContent };
}

async function signInAs(app, email) {
  await settle(); // let the mount's own getSession finish first, as a real page does before anyone types
  const before = players.length;
  fireEvent.change(app.c.querySelector('#login-email'), { target: { value: email } });
  fireEvent.change(app.c.querySelector('#login-password'), { target: { value: 'test-only-password' } });
  await act(async () => { fireEvent.submit(app.c.querySelector('.login-form')); });
  await waitFor(() => expect(players.length).toBeGreaterThan(before));
  const { player, events } = players[players.length - 1];
  act(() => events.onReady({ target: player }));
  await settle();
}
async function signOut(app) {
  await act(async () => { fireEvent.click(app.button('Sign Out')); });
  await waitFor(() => expect(app.c.querySelector('.login-form')).not.toBeNull());
}

// User A plays a favourite, queues another and leaves Recently Played open.
async function userAListens(app) {
  await signInAs(app, 'a@test.local');
  app.nav('Liked Songs');
  await waitFor(() => expect(app.rows().sort()).toEqual([A_QUEUED.title, A_SECRET.title]));
  fireEvent.click([...app.c.querySelectorAll('.track-name')].find(b => b.textContent.includes(A_SECRET.title)));
  fireEvent.click([...app.c.querySelectorAll('.track-row')].find(r => r.textContent.includes(A_QUEUED.title)).querySelector('[aria-label="Add to queue"]'));
  await waitFor(() => expect(env.db.pw_listening_history.some(r => r.video_id === A_SECRET.id)).toBe(true));
  app.nav('Recently Played');
  await waitFor(() => expect(app.rows()).toContain(A_SECRET.title));
  expect(app.nowPlaying()).toBe(A_SECRET.title);
  expect(app.queueTitles()).toEqual([A_QUEUED.title]);
}

function seedAccounts() {
  env.db.pw_favorites = [favourite(USER_A, A_SECRET), favourite(USER_A, A_QUEUED), favourite(USER_B, B_OWN)];
  env.db.pw_listening_history = [historyRow(USER_B, B_OWN)];
}

// Everything of User A's that User B must not see, on screen and in what the app would restore.
async function expectNothingOfA(app) {
  expect(app.nowPlaying()).not.toBe(A_SECRET.title);
  expect(app.queueTitles()).toEqual([]);
  for (const view of ['Recently Played', 'Liked Songs', 'Your Library', 'Home', 'Explore', 'Search']) {
    app.nav(view);
    for (const title of A_TITLES) expect(app.text()).not.toContain(title);
  }
}

describe('two accounts on one browser', () => {
  it('B sees none of A\'s history, queue, current song or snapshot, then A gets their own back', async () => {
    seedAccounts();
    const app = mount();
    await waitFor(() => expect(app.c.querySelector('.login-form')).not.toBeNull());

    // 1. A signs in and plays songs.
    await userAListens(app);

    // 2. A signs out. A's snapshot is kept under A's own key only.
    await signOut(app);
    expect(localStorage.getItem('purplewave-session-recovery-v1')).toBeNull();
    expect(JSON.parse(localStorage.getItem(`purplewave-session-recovery-v1:${USER_A}`)).current.id).toBe(A_SECRET.id);

    // 3–5. B signs in on the same browser: nothing of A's, and B's own data loads.
    await signInAs(app, 'b@test.local');
    await expectNothingOfA(app);
    app.nav('Recently Played');
    await waitFor(() => expect(app.rows()).toEqual([B_OWN.title]));
    app.nav('Liked Songs');
    await waitFor(() => expect(app.rows()).toEqual([B_OWN.title]));
    expect(localStorage.getItem(`purplewave-session-recovery-v1:${USER_B}`) || '').not.toContain(A_SECRET.id);
    expect(env.db.pw_listening_history.filter(r => r.user_id === USER_B).map(r => r.video_id)).toEqual([B_OWN.id]);

    // 6. A signs in again and recovers their own song, queue and history.
    await signOut(app);
    await signInAs(app, 'a@test.local');
    expect(app.nowPlaying()).toBe(A_SECRET.title);
    expect(app.queueTitles()).toEqual([A_QUEUED.title]);
    app.nav('Recently Played');
    await waitFor(() => expect(app.rows()).toEqual([A_SECRET.title]));
    expect(app.text()).not.toContain(B_OWN.title);
  });

  it('after a reload, restores only the signed-in account\'s own playback', async () => {
    seedAccounts();
    let app = mount();
    await userAListens(app);
    await signOut(app);
    cleanup();
    env.session = { user: { id: USER_B, email: 'b@test.local' } }; // B is still signed in when the page reloads
    app = mount();
    await waitFor(() => expect(players.length).toBe(1));
    act(() => players[0].events.onReady({ target: players[0].player }));
    await settle();
    await expectNothingOfA(app);
  });

  it('a signed-out user sees only the sign-in screen, with none of the previous account\'s state', async () => {
    seedAccounts();
    const app = mount();
    await userAListens(app);
    await signOut(app);
    expect(app.c.querySelector('.player-bar')).toBeNull();
    for (const title of A_TITLES) expect(app.text()).not.toContain(title);
    // A reload while signed out restores nothing either.
    cleanup();
    const reloaded = mount();
    await waitFor(() => expect(reloaded.c.querySelector('.login-form')).not.toBeNull());
    await settle();
    for (const title of A_TITLES) expect(reloaded.text()).not.toContain(title);
    expect(players).toHaveLength(0);
  });

  it('does not show A\'s data while B\'s session and data are still loading', async () => {
    seedAccounts();
    const app = mount();
    await userAListens(app);
    let release;
    env.gate = { userId: USER_B, promise: new Promise(r => { release = r; }) };
    // B signs in directly over A's session (no sign-out in between).
    await act(async () => {
      env.session = { user: { id: USER_B, email: 'b@test.local' } };
      env.listeners.forEach(cb => cb('SIGNED_IN', env.session));
    });
    // B's favourites and history have not arrived yet: the lists are empty, never A's.
    for (const title of A_TITLES) expect(app.text()).not.toContain(title);
    expect(app.nowPlaying()).not.toBe(A_SECRET.title);
    expect(app.c.querySelector('.sidebar [data-count]')).toBeNull();
    app.nav('Liked Songs');
    expect(app.rows()).toEqual([]);
    await act(async () => { release(); });
    await waitFor(() => expect(app.rows()).toEqual([B_OWN.title]));
    await expectNothingOfA(app);
  });

  it('A\'s songs never go into B\'s listening history', async () => {
    seedAccounts();
    const app = mount();
    await userAListens(app);
    await signOut(app);
    await signInAs(app, 'b@test.local');
    await settle(50);
    expect(env.db.pw_listening_history.filter(r => r.user_id === USER_B).map(r => r.video_id)).toEqual([B_OWN.id]);
  });
});

describe('Phase 15: signing out', () => {
  it('works without a connection: this device is signed out and shows nothing of the account', async () => {
    seedAccounts();
    const app = mount();
    await userAListens(app);
    env.offline = true;
    await signOut(app);
    expect(env.session).toBeNull();
    expect(app.c.querySelector('.player-bar')).toBeNull();
    for (const title of A_TITLES) expect(app.text()).not.toContain(title);
  });

  it('with a connection signs out everywhere, once', async () => {
    seedAccounts();
    const app = mount();
    await signInAs(app, 'a@test.local');
    await signOut(app);
    expect(env.signOuts).toEqual(['global']);
  });

  it('leaves neither the email nor the password in the sign-in form', async () => {
    seedAccounts();
    const app = mount();
    await signInAs(app, 'a@test.local');
    await signOut(app);
    expect(app.c.querySelector('#login-email').value).toBe('');
    expect(app.c.querySelector('#login-password').value).toBe('');
  });

  it('Shuffle and Repeat switched on by one account are off for the next', async () => {
    seedAccounts();
    const app = mount();
    const on = label => app.c.querySelector(`.player-bar [aria-label="${label}"]`).getAttribute('aria-pressed');
    await signInAs(app, 'a@test.local');
    for (const label of ['Shuffle', 'Repeat']) { fireEvent.click(app.c.querySelector(`.player-bar [aria-label="${label}"]`)); expect(on(label)).toBe('true'); }
    await signOut(app);
    await signInAs(app, 'b@test.local');
    expect([on('Shuffle'), on('Repeat')]).toEqual(['false', 'false']);
  });
});

describe('favourites', () => {
  it('load from Supabase, and old browser-stored liked songs are ignored and removed', async () => {
    localStorage.setItem('pw-liked', JSON.stringify([{ id: 'staleLike01', title: 'Stale Device Like', artist: 'Old' }]));
    localStorage.setItem('pw-recent', JSON.stringify([{ id: 'staleRecent', title: 'Stale Device Recent', artist: 'Old' }]));
    localStorage.setItem('purplewave-session-recovery-v1', JSON.stringify({ current: { id: 'staleSnap01', title: 'Stale Device Snapshot', artist: 'Old' }, playing: true }));
    seedAccounts();
    const app = mount();
    expect(app.text()).not.toContain('Stale Device');
    await signInAs(app, 'b@test.local');
    app.nav('Liked Songs');
    await waitFor(() => expect(app.rows()).toEqual([B_OWN.title]));
    expect(app.text()).not.toContain('Stale Device');
    app.nav('Recently Played');
    expect(app.rows()).toEqual([B_OWN.title]);
    expect(localStorage.getItem('pw-liked')).toBeNull();
    expect(localStorage.getItem('pw-recent')).toBeNull();
    expect(localStorage.getItem('purplewave-session-recovery-v1')).toBeNull();
  });
});

describe('Together room songs', () => {
  it('are not added to personal listening history; songs picked on this device are', async () => {
    expect(isAllowedRoomUser(ROOM_USER, TEST_URL)).toBe(true);
    env.room = { id: 'purplewave-testers', current_video_id: 'roomSong001', playback_position: 5, is_playing: true,
      command_seq: 10, command_id: 'c10', command_by: 'partner', command_type: 'track', updated_at: new Date().toISOString() };
    const app = mount();
    await signInAs(app, 'room@test.local');
    await waitFor(() => expect(app.text()).toContain('Together room connected'));
    await waitFor(() => expect(app.nowPlaying()).toBe('Shared YouTube song'));
    // The partner changes song.
    await act(async () => { env.roomHandler({ new: { ...env.room, current_video_id: 'roomSong002', command_seq: 11, command_id: 'c11', updated_at: new Date().toISOString() } }); });
    await settle(50);
    expect(env.db.pw_listening_history || []).toEqual([]);
    // This member picks a song: that one is theirs.
    app.nav('Explore');
    fireEvent.click(app.c.querySelectorAll('.track-row .track-name')[2]);
    await waitFor(() => expect((env.db.pw_listening_history || []).map(r => r.video_id)).toEqual(['TUVcZfQe-Kw']));
    expect(env.db.pw_listening_history[0].user_id).toBe(ROOM_USER);
    // The room's echo of that pick, and the partner's next song, add nothing more.
    await act(async () => { env.roomHandler({ new: { ...env.room, current_video_id: 'roomSong003', command_seq: env.seq + 1, command_id: 'p1', command_by: 'partner', updated_at: new Date().toISOString() } }); });
    await settle(50);
    expect(env.db.pw_listening_history.map(r => r.video_id)).toEqual(['TUVcZfQe-Kw']);
  });
});
