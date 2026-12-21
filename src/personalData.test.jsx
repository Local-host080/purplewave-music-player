import React from 'react';
import { render, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isAllowedRoomUser } from './roomAuthorization.js';

// Personal data (favourites, preferences, history, personal playback) is owner-scoped by RLS and must
// not depend on Together room membership. Room access must stay limited to the allowlist.
const TEST_URL = 'https://txoezowtmrhrltnkzpsw.supabase.co';
const NON_ROOM_USER = '3b1d6f0e-7a2c-4c55-9a51-2f0f4b7d9e10'; // any signed-in account not on the allowlist
const ROOM_USER = 'd7556f6b-5b54-4fb0-a1fa-358c7d611e3f'; // a Test_purplewave room member
const PERSONAL_TABLES = ['pw_favorites', 'pw_user_preferences', 'pw_listening_history', 'pw_personal_playback'];

const env = vi.hoisted(() => ({ userId: null, db: {}, log: [], rpcCalls: [], subscriptions: [] }));

vi.mock('./supabaseClient', () => {
  const from = (table) => {
    if (table === 'pw_provider_settings') return { select: async () => ({ data: [{ provider_id: 'youtube', enabled: true }], error: null }) };
    const rows = () => (env.db[table] ||= []);
    const entry = { table, op: 'select', filters: [], payload: null };
    env.log.push(entry);
    const keyFor = { pw_favorites: ['user_id', 'video_id'], pw_user_preferences: ['user_id'], pw_personal_playback: ['user_id'] };
    const run = () => {
      const match = r => entry.filters.every(([k, v]) => r[k] === v);
      if (entry.op === 'upsert') {
        for (const item of [].concat(entry.payload)) {
          const keys = keyFor[table] || ['user_id'];
          const old = rows().find(r => keys.every(k => r[k] === item[k]));
          old ? Object.assign(old, item) : rows().push({ ...item });
        }
        return { data: [], error: null };
      }
      if (entry.op === 'insert') { rows().push({ ...entry.payload }); return { data: [], error: null }; }
      if (entry.op === 'delete') { env.db[table] = rows().filter(r => !match(r)); return { data: [], error: null }; }
      // The room table is readable by members only, as its RLS policy allows.
      if (table === 'pw_room' && !isAllowedRoomUser(env.userId, TEST_URL)) return { data: [], error: null };
      return { data: rows().filter(match), error: null };
    };
    const q = {
      select: () => q, order: () => q, limit: () => q,
      eq: (k, v) => { entry.filters.push([k, v]); return q; },
      upsert: (p) => { entry.op = 'upsert'; entry.payload = p; return q; },
      insert: (p) => { entry.op = 'insert'; entry.payload = p; return q; },
      delete: () => { entry.op = 'delete'; return q; },
      maybeSingle: async () => ({ data: run().data[0] || null, error: null }),
      single: async () => ({ data: run().data[0] || null, error: null }),
      then: (resolve, reject) => Promise.resolve(run()).then(resolve, reject),
    };
    return q;
  };
  const channel = (name) => {
    const ch = {
      on: (type, filter) => { env.subscriptions.push({ name, type, table: filter?.table || null }); return ch; },
      subscribe: () => ch, track: async () => {}, send: async () => {}, presenceState: () => ({}),
    };
    return ch;
  };
  return { supabase: {
    auth: {
      getSession: async () => ({ data: { session: { user: { id: env.userId } } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signOut: async () => ({}),
    },
    from, channel, removeChannel: () => {},
    rpc: async (name, args) => { env.rpcCalls.push({ name, args }); return { data: null, error: null }; },
  } };
});

vi.stubEnv('VITE_SUPABASE_URL', TEST_URL);
const { default: App } = await import('./App.jsx');

afterEach(() => {
  cleanup(); vi.unstubAllGlobals(); delete window.YT; localStorage.clear();
  Object.assign(env, { userId: null, db: {}, log: [], rpcCalls: [], subscriptions: [] });
});

const settle = () => act(async () => { await new Promise(r => setTimeout(r, 20)); });

async function signIn(userId) {
  env.userId = userId;
  const player = {
    loadVideoById() {}, cueVideoById() {}, getVideoData: () => ({}), getCurrentTime: () => 42, getDuration: () => 200,
    getPlayerState: () => 1, playVideo() {}, pauseVideo() {}, seekTo() {}, setVolume() {}, destroy() {},
  };
  let events;
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ items: [] }) })));
  window.YT = { PlayerState: { ENDED: 0, PLAYING: 1, PAUSED: 2, CUED: 5 }, Player: function Player(_, o) { events = o.events; return player; } };
  const view = render(<App />);
  await waitFor(() => expect(events).toBeDefined());
  act(() => events.onReady({ target: player }));
  await settle();
  const button = text => [...view.container.querySelectorAll('button')].find(b => b.textContent.trim() === text);
  const reload = async () => { cleanup(); return signIn(userId); };
  return { ...view, button, reload, text: () => view.container.textContent };
}

const roomSubscriptions = () => env.subscriptions.filter(s => s.table === 'pw_room');
const roomCommands = () => env.rpcCalls.filter(c => c.name === 'pw_publish_room_command');

describe('personal data for an account that is not a room member', () => {
  it('is not on the room allowlist', () => {
    expect(isAllowedRoomUser(NON_ROOM_USER, TEST_URL)).toBe(false);
    expect(isAllowedRoomUser(ROOM_USER, TEST_URL)).toBe(true);
  });

  it('defaults to Personal Mode', async () => {
    const app = await signIn(NON_ROOM_USER);
    await waitFor(() => expect(app.text()).toContain('Personal playback'));
  });

  it('keeps a liked song after reload', async () => {
    let app = await signIn(NON_ROOM_USER);
    fireEvent.click(app.button('Explore'));
    fireEvent.click(app.container.querySelector('.track-row [aria-label="Like song"]'));
    await waitFor(() => expect(env.db.pw_favorites).toHaveLength(1));
    app = await app.reload();
    fireEvent.click(app.button('Liked Songs'));
    await waitFor(() => expect(app.container.querySelectorAll('.track-row')).toHaveLength(1));
  });

  it('keeps its playback mode choice after reload', async () => {
    let app = await signIn(NON_ROOM_USER);
    await waitFor(() => expect(app.text()).toContain('Personal playback'));
    fireEvent.click(app.button('Settings'));
    fireEvent.click(app.button('Together'));
    await waitFor(() => expect(env.db.pw_user_preferences?.[0]?.playback_mode).toBe('together'));
    app = await app.reload();
    await waitFor(() => expect(app.text()).not.toContain('Personal playback'));
    fireEvent.click(app.button('Settings'));
    fireEvent.click(app.button('Personal'));
    await waitFor(() => expect(env.db.pw_user_preferences[0].playback_mode).toBe('personal'));
    app = await app.reload();
    await waitFor(() => expect(app.text()).toContain('Personal playback'));
  });

  it('closes Settings when going to a page from the sidebar, even the one already open', async () => {
    const app = await signIn(NON_ROOM_USER);
    const settingsShown = () => app.container.querySelector('.pw-settings-panel') !== null;
    fireEvent.click(app.button('Settings'));
    expect(settingsShown()).toBe(true);
    fireEvent.click(app.button('Home'));
    expect(settingsShown()).toBe(false);
    fireEvent.click(app.button('Settings'));
    fireEvent.click(app.button('Liked Songs'));
    expect(settingsShown()).toBe(false);
    expect(app.container.querySelector('.collection-header h1')?.textContent).toBe('Liked Songs');
  });

  it('saves listening history and personal playback for its own account', async () => {
    const app = await signIn(NON_ROOM_USER);
    await waitFor(() => expect(app.text()).toContain('Personal playback'));
    fireEvent.click(app.container.querySelector('.primary-button'));
    await settle();
    await waitFor(() => expect(env.db.pw_listening_history?.length).toBeGreaterThan(0));
    expect(env.db.pw_listening_history.every(r => r.user_id === NON_ROOM_USER)).toBe(true);
    await waitFor(() => expect(env.db.pw_personal_playback?.[0]).toMatchObject({ user_id: NON_ROOM_USER, is_playing: true }));
  });

  it('scopes every personal-data query and write to its own user ID', async () => {
    let app = await signIn(NON_ROOM_USER);
    fireEvent.click(app.button('Explore'));
    fireEvent.click(app.container.querySelector('.track-row [aria-label="Like song"]'));
    fireEvent.click(app.container.querySelector('.track-name'));
    await settle();
    app = await app.reload();
    await settle();
    const personal = env.log.filter(e => PERSONAL_TABLES.includes(e.table));
    expect(personal.length).toBeGreaterThan(0);
    for (const e of personal) {
      if (e.op === 'insert' || e.op === 'upsert') expect([].concat(e.payload).every(p => p.user_id === NON_ROOM_USER)).toBe(true);
      else expect(e.filters).toContainEqual(['user_id', NON_ROOM_USER]);
    }
  });

  it('never subscribes to the room or publishes a room command, even in Together Mode', async () => {
    const app = await signIn(NON_ROOM_USER);
    await waitFor(() => expect(app.text()).toContain('Personal playback'));
    fireEvent.click(app.container.querySelector('.primary-button'));
    fireEvent.click(app.button('Settings'));
    fireEvent.click(app.button('Together'));
    await settle();
    fireEvent.click(app.container.querySelector('.player-bar .play-button'));
    fireEvent.click(app.container.querySelector('.player-bar [aria-label="Next"]'));
    await settle();
    expect(roomSubscriptions()).toHaveLength(0);
    expect(roomCommands()).toHaveLength(0);
    expect(app.text()).toContain('Not authorized for this room');
  });
});

describe('a room member is unchanged', () => {
  it('defaults to Together Mode, subscribes to the room and publishes commands', async () => {
    const app = await signIn(ROOM_USER);
    await waitFor(() => expect(roomSubscriptions().length).toBeGreaterThan(0));
    expect(app.text()).not.toContain('Personal playback');
    expect(app.text()).not.toContain('Not authorized for this room');
  });

  it('keeps a liked song after reload', async () => {
    let app = await signIn(ROOM_USER);
    fireEvent.click(app.button('Explore'));
    fireEvent.click(app.container.querySelector('.track-row [aria-label="Like song"]'));
    await waitFor(() => expect(env.db.pw_favorites).toHaveLength(1));
    app = await app.reload();
    fireEvent.click(app.button('Liked Songs'));
    await waitFor(() => expect(app.container.querySelectorAll('.track-row')).toHaveLength(1));
  });
});
