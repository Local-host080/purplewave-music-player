import React from 'react';
import { render, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getRoomIdForUser } from './roomAuthorization.js';

// Playlists in the Library when the database changes under the app: a partner deletes or unshares a
// shared playlist, adds songs, or the load fails. The mock applies the playlist rules of
// Test_purplewave (checked there by 20261221_test_library_permissions.test.sql): you see your own
// playlists and your room's shared ones, and a change to a playlist you cannot see touches no rows
// and returns no error, as PostgREST does.
const TEST_URL = 'https://txoezowtmrhrltnkzpsw.supabase.co';
const OWNER = '221500ab-9ba4-494b-8de0-77fbdd19d1c0'; // purplewave-private
const PARTNER = 'c90f60e2-fd86-4f6c-93cc-d2d7ec31f8c1'; // purplewave-private
const OUTSIDER = '3b1d6f0e-7a2c-4c55-9a51-2f0f4b7d9e10'; // no room

const env = vi.hoisted(() => ({ session: null, listeners: [], playlists: [], tracks: [], nextId: 100, gate: null, hold: null, failLoad: false }));

vi.mock('./supabaseClient', () => {
  const uid = () => env.session?.user?.id || null;
  const visible = p => p && (p.user_id === uid() || (p.room_id && p.room_id === env.roomOf(uid())));
  const from = table => {
    const q = { op: 'select', filters: [], values: null, returning: false };
    const match = row => q.filters.every(([k, v]) => row[k] === v);
    const run = () => {
      if (table === 'pw_provider_settings') return { data: [{ provider_id: 'youtube', enabled: true }], error: null };
      if (table === 'pw_personal_playlists') {
        if (q.op === 'select') {
          if (env.failLoad) return { data: null, error: { message: 'network down' } };
          return { data: env.playlists.filter(visible).map(p => ({ ...p, pw_personal_playlist_tracks: env.tracks.filter(t => t.playlist_id === p.id) })), error: null };
        }
        if (q.op === 'insert') {
          if (q.values.user_id !== uid()) return { data: null, error: { message: 'RLS' } };
          const row = { id: env.nextId++, room_id: null, created_at: new Date().toISOString(), ...q.values };
          env.playlists.push(row);
          return { data: [row], error: null };
        }
        const hit = env.playlists.filter(p => match(p) && visible(p));
        if (q.op === 'update') hit.forEach(p => Object.assign(p, q.values));
        if (q.op === 'delete') { env.playlists = env.playlists.filter(p => !hit.includes(p)); env.tracks = env.tracks.filter(t => !hit.some(p => p.id === t.playlist_id)); }
        return { data: q.returning ? hit.map(p => ({ id: p.id })) : null, error: null };
      }
      if (table === 'pw_personal_playlist_tracks') {
        const playlistVisible = id => visible(env.playlists.find(p => p.id === id));
        if (q.op === 'upsert') {
          if (!playlistVisible(q.values.playlist_id)) return { data: null, error: { message: 'RLS' } };
          if (!env.tracks.some(t => t.playlist_id === q.values.playlist_id && t.video_id === q.values.video_id)) env.tracks.push({ ...q.values, added_at: new Date().toISOString() });
          return { data: null, error: null };
        }
        const hit = env.tracks.filter(t => match(t) && playlistVisible(t.playlist_id));
        if (q.op === 'delete') env.tracks = env.tracks.filter(t => !hit.includes(t));
        return { data: q.returning ? hit.map(t => ({ video_id: t.video_id })) : null, error: null };
      }
      return { data: q.op === 'select' ? [] : null, error: null };
    };
    // A held load answers with the data as it was when it was asked, like a slow network request.
    // A held change reaches the database at once, but its answer comes late.
    const settle = () => {
      if (env.hold && q.op !== 'select') { const answer = run(); return env.hold.promise.then(() => answer); }
      if (!(table === 'pw_personal_playlists' && q.op === 'select' && env.gate)) return Promise.resolve().then(run);
      const answer = JSON.parse(JSON.stringify(run()));
      return env.gate.promise.then(() => answer);
    };
    const chain = {
      select: () => { if (q.op !== 'select') q.returning = true; return chain; },
      order: () => chain, limit: () => chain,
      eq: (k, v) => { q.filters.push([k, v]); return chain; },
      insert: values => { q.op = 'insert'; q.values = values; return chain; },
      upsert: values => { q.op = 'upsert'; q.values = values; return chain; },
      update: values => { q.op = 'update'; q.values = values; return chain; },
      delete: () => { q.op = 'delete'; return chain; },
      single: async () => { const r = await settle(); return { data: r.data?.[0] || null, error: r.error }; },
      maybeSingle: async () => { const r = await settle(); return { data: r.data?.[0] || null, error: r.error }; },
      then: (res, rej) => settle().then(res, rej),
    };
    return chain;
  };
  const channel = () => { const ch = { on: () => ch, subscribe: () => ch, track: async () => {}, presenceState: () => ({}) }; return ch; };
  return { supabase: {
    auth: {
      getSession: async () => ({ data: { session: env.session } }),
      onAuthStateChange: cb => { env.listeners.push(cb); return { data: { subscription: { unsubscribe() { env.listeners = env.listeners.filter(l => l !== cb); } } } }; },
      signOut: async () => ({}),
    },
    from, channel, removeChannel: () => {},
    rpc: async () => ({ data: null, error: null }),
  } };
});

vi.stubEnv('VITE_SUPABASE_URL', TEST_URL);
env.roomOf = id => getRoomIdForUser(id, TEST_URL);
const { default: App } = await import('./App.jsx');

afterEach(() => {
  cleanup(); vi.unstubAllGlobals(); delete window.YT; localStorage.clear();
  Object.assign(env, { session: null, listeners: [], playlists: [], tracks: [], nextId: 100, gate: null, hold: null, failLoad: false });
});

const settle = (ms = 20) => act(async () => { await new Promise(r => setTimeout(r, ms)); });
const song = (playlistId, id, title) => ({ playlist_id: playlistId, video_id: id, title, artist: 'Artist', thumbnail: null, added_at: new Date().toISOString() });
const SHARED = () => ({ id: 1, user_id: OWNER, name: 'Our Songs', room_id: 'purplewave-private', created_at: '2026-12-01T00:00:00Z' });
const PRIVATE = () => ({ id: 2, user_id: OWNER, name: 'Owner Only', room_id: null, created_at: '2026-12-02T00:00:00Z' });

function gate() { let release; const promise = new Promise(r => { release = r; }); env.gate = { promise, release }; }
// The view the app reopens on, as its per-account recovery snapshot records it.
const reopenOn = (userId, activeView) => localStorage.setItem(`purplewave-session-recovery-v1:${userId}`, JSON.stringify({ activeView }));

async function open(userId) {
  env.session = { user: { id: userId, email: 'someone@example.com', user_metadata: {} } };
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ items: [] }) })));
  window.YT = { PlayerState: { ENDED: 0, PLAYING: 1, PAUSED: 2 }, Player: function Player() { return { loadVideoById() {}, cueVideoById() {}, getVideoData: () => ({}), getCurrentTime: () => 0, getDuration: () => 0, getPlayerState: () => -1, playVideo() {}, pauseVideo() {}, seekTo() {}, setVolume() {}, destroy() {} }; } };
  const view = render(<App />);
  await settle();
  const c = view.container;
  return {
    c,
    title: () => c.querySelector('.collection-header h1')?.textContent,
    toast: () => c.querySelector('.toast')?.textContent,
    rows: () => [...c.querySelectorAll('.track-row .track-name strong')].map(n => n.textContent),
    button: text => [...c.querySelectorAll('button')].find(b => b.textContent.trim() === text),
    sidebarPlaylist: name => [...c.querySelectorAll('.sidebar .nav-link')].find(b => b.textContent.trim() === name),
    nav: label => fireEvent.click([...c.querySelectorAll('.sidebar .nav-link')].find(b => b.textContent.trim() === label)),
  };
}
async function switchTo(userId) {
  await act(async () => { env.session = { user: { id: userId, email: 'someone@example.com', user_metadata: {} } }; env.listeners.forEach(cb => cb('SIGNED_IN', env.session)); });
  await settle();
}
const refocus = () => act(async () => { window.dispatchEvent(new Event('focus')); await new Promise(r => setTimeout(r, 20)); });

describe('a playlist that is not (or no longer) there', () => {
  it('reopening the app on a playlist shows a loading state, never the raw view id, then the playlist', async () => {
    env.playlists = [PRIVATE()];
    env.tracks = [song(2, 'aaaaaaaaaa1', 'Owner Song')];
    reopenOn(OWNER, 'playlist:2');
    gate();
    const app = await open(OWNER);
    expect(app.title()).not.toMatch(/playlist:/);
    expect(app.c.textContent).not.toContain('This playlist is ready for a soundtrack.');
    expect(app.c.textContent).toContain('Loading playlist');
    await act(async () => { env.gate.release(); });
    await settle();
    expect(app.title()).toBe('Owner Only');
    expect(app.rows()).toEqual(['Owner Song']);
  });

  it('a shared playlist the partner deleted while it was open goes back to Your Library and says so', async () => {
    env.playlists = [SHARED()];
    reopenOn(PARTNER, 'playlist:1');
    const app = await open(PARTNER);
    expect(app.title()).toBe('Our Songs');
    env.playlists = []; // the owner deletes it
    await refocus();
    expect(app.title()).toBe('Your Library');
    expect(app.toast()).toBe('That playlist is no longer available');
  });

  it('renaming a shared playlist the owner has just unshared says so, instead of "Playlist renamed"', async () => {
    env.playlists = [SHARED()];
    reopenOn(PARTNER, 'playlist:1');
    const app = await open(PARTNER);
    env.playlists[0].room_id = null; // the owner stops sharing it
    vi.stubGlobal('prompt', () => 'Hijacked');
    await act(async () => { fireEvent.click(app.button('Rename')); });
    await settle();
    expect(env.playlists[0].name).toBe('Our Songs');
    expect(app.toast()).toBe('That playlist is no longer available');
    expect(app.title()).toBe('Your Library');
  });

  it('deleting a shared playlist the owner has just unshared says so, instead of "Playlist deleted"', async () => {
    env.playlists = [SHARED()];
    reopenOn(PARTNER, 'playlist:1');
    const app = await open(PARTNER);
    env.playlists[0].room_id = null;
    vi.stubGlobal('confirm', () => true);
    await act(async () => { fireEvent.click(app.button('Delete')); });
    await settle();
    expect(env.playlists).toHaveLength(1);
    expect(app.toast()).toBe('That playlist is no longer available');
    expect(app.sidebarPlaylist('Our Songs')).toBeUndefined();
  });

  it('a failed load says so instead of looking like there are no playlists', async () => {
    env.playlists = [PRIVATE()];
    env.failLoad = true;
    reopenOn(OWNER, 'playlist:2');
    const app = await open(OWNER);
    expect(app.toast()).toBe('Could not load your playlists');
    expect(app.title()).not.toMatch(/playlist:/);
    expect(app.c.textContent).toContain('Could not load this playlist');
    env.failLoad = false;
    await refocus();
    expect(app.title()).toBe('Owner Only');
  });
});

describe('shared playlist changes', () => {
  it('opening a shared playlist shows the partner\'s latest songs without a reload or refocus', async () => {
    env.playlists = [SHARED()];
    env.tracks = [song(1, 'aaaaaaaaaa1', 'First Song')];
    const app = await open(PARTNER);
    env.tracks.push(song(1, 'aaaaaaaaaa2', 'Added By Owner')); // the owner adds a song on their device
    env.playlists[0].name = 'Our Songs (renamed)';
    fireEvent.click(app.sidebarPlaylist('Our Songs'));
    await settle();
    expect(app.title()).toBe('Our Songs (renamed)');
    expect(app.rows()).toEqual(['First Song', 'Added By Owner']);
  });

  it('a load that started before an edit does not undo the edit when it answers', async () => {
    env.playlists = [SHARED()];
    env.tracks = [song(1, 'aaaaaaaaaa1', 'First Song'), song(1, 'aaaaaaaaaa2', 'Second Song')];
    reopenOn(PARTNER, 'playlist:1');
    const app = await open(PARTNER);
    gate();
    await refocus(); // a load starts and is slow to answer
    await act(async () => { fireEvent.click(app.c.querySelector('[aria-label="Remove Second Song from playlist"]')); });
    expect(app.rows()).toEqual(['First Song']);
    await act(async () => { const held = env.gate; env.gate = null; held.release(); });
    await settle();
    expect(app.rows()).toEqual(['First Song']);
    expect(env.tracks.map(t => t.title)).toEqual(['First Song']);
  });

  it('a removal the partner already made still ends with the song gone, not an error', async () => {
    env.playlists = [SHARED()];
    env.tracks = [song(1, 'aaaaaaaaaa1', 'First Song'), song(1, 'aaaaaaaaaa2', 'Second Song')];
    reopenOn(PARTNER, 'playlist:1');
    const app = await open(PARTNER);
    env.tracks = env.tracks.filter(t => t.video_id !== 'aaaaaaaaaa2'); // the owner removes it first
    await act(async () => { fireEvent.click(app.c.querySelector('[aria-label="Remove Second Song from playlist"]')); });
    await settle();
    expect(app.rows()).toEqual(['First Song']);
    expect(app.toast()).toBe('Removed from playlist');
  });
});

describe('Phase 15: no message about something that did not happen', () => {
  it('removing a song from a playlist that is no longer shared ends on the Library and says why', async () => {
    env.playlists = [SHARED()];
    env.tracks = [song(1, 'aaaaaaaaaa1', 'First Song'), song(1, 'aaaaaaaaaa2', 'Second Song')];
    reopenOn(PARTNER, 'playlist:1');
    const app = await open(PARTNER);
    env.playlists[0].room_id = null; // the owner stops sharing it
    await act(async () => { fireEvent.click(app.c.querySelector('[aria-label="Remove Second Song from playlist"]')); });
    await settle();
    expect(env.tracks).toHaveLength(2);
    expect(app.toast()).toBe('That playlist is no longer available');
    expect(app.title()).toBe('Your Library');
  });

  it('sharing changed on a playlist the partner has just deleted says it is gone', async () => {
    env.playlists = [SHARED()];
    reopenOn(OWNER, 'playlist:1');
    const app = await open(OWNER);
    env.playlists = []; // the partner deletes it
    await act(async () => { fireEvent.click(app.button('Stop sharing')); });
    await settle();
    expect(app.toast()).toBe('That playlist is no longer available');
    expect(app.sidebarPlaylist('Our Songs')).toBeUndefined();
  });
});

describe('Phase 15: answers that arrive after another account signed in', () => {
  const late = async (start) => {
    const release = (() => { let done; const promise = new Promise(r => { done = r; }); env.hold = { promise }; return done; })();
    await start();
    await switchTo(OUTSIDER);
    env.hold = null;
    await act(async () => { release(); });
    await settle();
  };
  const quiet = app => {
    expect(app.c.textContent).not.toContain('Owner Only');
    expect(app.c.textContent).not.toContain('Secret Plans');
    expect(app.toast()).toBeUndefined();
  };

  it('a new playlist is not shown to the next account', async () => {
    const app = await open(OWNER);
    app.nav('Your Library');
    vi.stubGlobal('prompt', () => 'Secret Plans');
    await late(() => act(async () => { fireEvent.click(app.button('New playlist')); }));
    expect(env.playlists.map(p => p.user_id)).toEqual([OWNER]); // it was made, for its owner
    quiet(app);
  });

  it('a song added to a private playlist does not name that playlist to the next account', async () => {
    env.playlists = [PRIVATE()];
    const app = await open(OWNER);
    app.nav('Explore');
    fireEvent.click(app.c.querySelector('.track-row [aria-label="Add to playlist"]'));
    await late(() => act(async () => { fireEvent.click([...app.c.querySelectorAll('.playlist-picker .nav-link')].find(b => b.textContent === 'Owner Only')); }));
    quiet(app);
  });

  for (const action of ['Rename', 'Delete', 'Share with partner']) it(`${action}: the page and messages of the next account are left alone`, async () => {
    env.playlists = [PRIVATE()];
    reopenOn(OWNER, 'playlist:2');
    const app = await open(OWNER);
    vi.stubGlobal('prompt', () => 'Secret Plans');
    vi.stubGlobal('confirm', () => true);
    await late(() => act(async () => { fireEvent.click(app.button(action)); }));
    quiet(app);
    expect(app.c.querySelector('.home-greeting')).not.toBeNull(); // still on its own Home
  });

  it('a song removed from a playlist: no message for the next account', async () => {
    env.playlists = [PRIVATE()];
    env.tracks = [song(2, 'aaaaaaaaaa1', 'First Song')];
    reopenOn(OWNER, 'playlist:2');
    const app = await open(OWNER);
    await late(() => act(async () => { fireEvent.click(app.c.querySelector('[aria-label="Remove First Song from playlist"]')); }));
    quiet(app);
  });
});

describe('playlists and accounts', () => {
  it('survive a reload, stay with their account when another signs in, and come back', async () => {
    env.playlists = [PRIVATE(), SHARED()];
    let app = await open(OWNER);
    expect(app.sidebarPlaylist('Owner Only')).toBeDefined();
    cleanup();
    app = await open(OWNER); // a reload
    expect(app.sidebarPlaylist('Owner Only')).toBeDefined();
    expect(app.sidebarPlaylist('Our Songs')).toBeDefined();
    await switchTo(OUTSIDER);
    expect(app.sidebarPlaylist('Owner Only')).toBeUndefined();
    expect(app.sidebarPlaylist('Our Songs')).toBeUndefined();
    await switchTo(PARTNER);
    expect(app.sidebarPlaylist('Owner Only')).toBeUndefined();
    expect(app.sidebarPlaylist('Our Songs')).toBeDefined();
    await switchTo(OWNER);
    expect(app.sidebarPlaylist('Owner Only')).toBeDefined();
  });

  it('create, rename and delete reach the database and the sidebar', async () => {
    const app = await open(OUTSIDER);
    app.nav('Your Library');
    vi.stubGlobal('prompt', () => 'Road Trip');
    await act(async () => { fireEvent.click(app.button('New playlist')); });
    expect(env.playlists.map(p => [p.name, p.user_id])).toEqual([['Road Trip', OUTSIDER]]);
    fireEvent.click(app.sidebarPlaylist('Road Trip'));
    await settle();
    vi.stubGlobal('prompt', () => 'Road Trip 2');
    await act(async () => { fireEvent.click(app.button('Rename')); });
    expect(env.playlists[0].name).toBe('Road Trip 2');
    expect(app.toast()).toBe('Playlist renamed');
    vi.stubGlobal('confirm', () => true);
    await act(async () => { fireEvent.click(app.button('Delete')); });
    expect(env.playlists).toEqual([]);
    expect(app.toast()).toBe('Playlist deleted');
    expect(app.title()).toBe('Your Library');
  });
});
