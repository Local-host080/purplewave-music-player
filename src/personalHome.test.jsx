import React from 'react';
import { render, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Home for independent accounts, against a stand-in for Supabase that keeps rows per account and applies
// the same rules as Test_purplewave: personal tables are owner-only, playlists are the owner's plus the
// ones shared with a room the account belongs to.
const TEST_URL = 'https://txoezowtmrhrltnkzpsw.supabase.co';
const OWNER = '221500ab-9ba4-494b-8de0-77fbdd19d1c0'; // purplewave-private
const PARTNER = 'c90f60e2-fd86-4f6c-93cc-d2d7ec31f8c1'; // purplewave-private
const TESTER = 'd7556f6b-5b54-4fb0-a1fa-358c7d611e3f'; // purplewave-testers
const A = 'user-a', B = 'user-b';

const env = vi.hoisted(() => ({ users: {}, uid: null, listeners: [], db: {}, reads: [], fail: {}, hold: {}, saves: [], saveError: null }));

vi.mock('./supabaseClient', () => {
  const OWNER_ONLY = ['pw_favorites', 'pw_listening_history', 'pw_user_preferences', 'pw_personal_playback'];
  const ROOMS = { '221500ab-9ba4-494b-8de0-77fbdd19d1c0': 'purplewave-private', 'c90f60e2-fd86-4f6c-93cc-d2d7ec31f8c1': 'purplewave-private', 'd7556f6b-5b54-4fb0-a1fa-358c7d611e3f': 'purplewave-testers' };
  const session = () => (env.uid ? { user: { id: env.uid, email: 'x@example.com', user_metadata: env.users[env.uid] || {} } } : null);
  const emit = event => env.listeners.forEach(cb => cb(event, session()));
  const from = table => {
    if (table === 'pw_provider_settings') return { select: async () => ({ data: [{ provider_id: 'youtube', enabled: true }], error: null }) };
    const uid = env.uid; // the account whose token the request carries
    const entry = { op: 'select', filters: [], row: null };
    const visible = r => table === 'pw_personal_playlists' ? r.user_id === uid || (r.room_id && r.room_id === ROOMS[uid]) : !OWNER_ONLY.includes(table) || r.user_id === uid;
    const run = () => {
      const rows = env.db[table] ||= [];
      if (entry.op === 'select') {
        env.reads.push({ table, uid, filters: entry.filters });
        if (env.fail[table]) return { data: null, error: { message: 'offline' } };
        return { data: rows.filter(r => visible(r) && entry.filters.every(([k, v]) => r[k] === v)), error: null };
      }
      if (entry.op === 'delete') env.db[table] = rows.filter(r => !(visible(r) && entry.filters.every(([k, v]) => r[k] === v)));
      else if (OWNER_ONLY.includes(table) && entry.row.user_id !== uid) return { data: null, error: { message: 'RLS: not your row' } };
      else rows.unshift({ played_at: new Date().toISOString(), ...entry.row });
      return { data: [], error: null };
    };
    const settle = async () => { const held = env.hold[`${uid}:${table}:${entry.op}`]; if (held) await held; return run(); };
    const q = {
      select: () => q, order: () => q, limit: () => q, update: () => q,
      eq: (k, v) => { entry.filters.push([k, v]); return q; },
      upsert: row => { entry.op = 'upsert'; entry.row = row; return q; },
      insert: row => { entry.op = 'insert'; entry.row = row; return q; },
      delete: () => { entry.op = 'delete'; return q; },
      maybeSingle: async () => { const r = await settle(); return { ...r, data: r.data?.[0] || null }; },
      then: (ok, no) => settle().then(ok, no),
    };
    return q;
  };
  const channel = () => { const ch = { on: () => ch, subscribe: () => ch, track: async () => {}, presenceState: () => ({}) }; return ch; };
  return { supabase: {
    auth: {
      getSession: async () => ({ data: { session: session() } }),
      onAuthStateChange: cb => { env.listeners.push(cb); return { data: { subscription: { unsubscribe() { env.listeners = env.listeners.filter(l => l !== cb); } } } }; },
      signOut: async () => { env.uid = null; emit('SIGNED_OUT'); return {}; },
      updateUser: async ({ data }) => {
        const uid = env.uid;
        env.saves.push({ uid, data });
        if (env.hold.save) await env.hold.save;
        if (env.saveError) return { data: null, error: { message: env.saveError } };
        env.users[uid] = { ...env.users[uid], ...data };
        if (env.uid === uid) emit('USER_UPDATED');
        return { data: {}, error: null };
      },
    },
    from, channel, removeChannel: () => {}, rpc: async () => ({ data: null, error: null }),
  } };
});

vi.stubEnv('VITE_SUPABASE_URL', TEST_URL);
vi.stubEnv('VITE_YOUTUBE_API_KEY', 'test-key');
const { default: App } = await import('./App.jsx');
// Picks rotate from day to day, so the date is fixed; timers stay real.
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 22, 12) }); });

const song = (id, title, artist) => ({ id: id.padEnd(11, '_'), title, artist });
const many = (prefix, artist, n = 6) => Array.from({ length: n }, (_, i) => song(`${prefix}${i}`, `${artist} tune ${i}`, artist));
const ARIJIT = many('ar', 'Arijit Singh'), WEEKND = many('wk', 'The Weeknd'), ADELE = many('ad', 'Adele');
const FRESH = ['One', 'Two', 'Three', 'Four', 'Five', 'Six'].map((n, i) => song(`fr${i}`, `Fresh ${n}`, `Newcomer ${n}`));
const LOFI = many('lo', 'Lofi House'), PARTY = many('pa', 'Party House');
const SEARCHES = { 'arijit singh songs': ARIJIT, 'the weeknd songs': WEEKND, 'adele songs': ADELE, 'new music this week': FRESH, 'lofi songs': LOFI, 'party songs': PARTY, 'new lofi songs': FRESH,
  yellow: [song('y1', 'Coldplay - Yellow (Official Video)', 'Coldplay'), song('y2', 'Yellow (Lyrics)', 'Coldplay'), song('y3', 'Yellow (Live)', 'Coldplay'), song('y4', 'Yellow', 'Some Cover Band')] };

afterEach(() => {
  cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); delete window.YT; localStorage.clear();
  Object.assign(env, { users: {}, uid: null, listeners: [], db: {}, reads: [], fail: {}, hold: {}, saves: [], saveError: null });
});

const settle = (ms = 20) => act(async () => { await new Promise(r => setTimeout(r, ms)); });
const row = (user_id, t, extra = {}) => ({ user_id, video_id: t.id, title: t.title, artist: t.artist, thumbnail: '', ...extra });
const plays = (uid, tracks) => tracks.map((t, i) => row(uid, t, { played_at: new Date(Date.now() - i * 60000).toISOString() }));
const favs = (uid, tracks) => tracks.map(t => row(uid, t));
const playlist = (id, user_id, room_id, tracks) => ({ id, name: id, user_id, room_id, pw_personal_playlist_tracks: tracks.map((t, i) => ({ video_id: t.id, title: t.title, artist: t.artist, added_at: `2026-12-0${i + 1}` })) });
const deferred = () => { let open; const promise = new Promise(r => { open = r; }); return { promise, open }; };

async function open(uid, { youtube = 'ok' } = {}) {
  env.uid = uid;
  const net = { youtube };
  const searches = [], held = {};
  vi.stubGlobal('fetch', vi.fn(async url => {
    const q = new URL(String(url)).searchParams.get('q')?.toLowerCase();
    if (q) searches.push(q);
    if (held[q]) await held[q].promise;
    if (net.youtube === 'down') throw new Error('offline');
    const items = (SEARCHES[q] || []).map(t => ({ id: { videoId: t.id }, snippet: { title: t.title, channelTitle: t.artist, thumbnails: {} } }));
    return { ok: true, status: 200, json: async () => ({ items }) };
  }));
  let events;
  const player = { loadVideoById({ videoId }) { player.id = videoId; }, cueVideoById({ videoId }) { player.id = videoId; }, getVideoData: () => ({ video_id: player.id }), getCurrentTime: () => 0, getDuration: () => 0, getPlayerState: () => 1, playVideo() {}, pauseVideo() {}, seekTo() {}, setVolume() {}, mute() {}, unMute() {}, destroy() {} };
  window.YT = { PlayerState: { ENDED: 0, PLAYING: 1, PAUSED: 2 }, Player: function Player(_, o) { events = o.events; return player; } };
  const c = render(<App />).container;
  await settle();
  if (events) act(() => events.onReady({ target: player }));
  await settle();
  const section = title => [...c.querySelectorAll('.home-view .section-block')].find(s => s.querySelector('h2')?.textContent === title);
  const songs = title => [...(section(title)?.querySelectorAll('.rail-card strong, .track-name strong') || [])].map(n => n.textContent);
  const button = (text, root = c) => [...root.querySelectorAll('button')].find(b => b.textContent.trim() === text);
  const onTop = () => [...c.querySelectorAll('.home-hero-title, .quick-pick strong')].map(n => n.textContent);
  const search = async term => {
    const input = c.querySelector('.search-box input');
    fireEvent.change(input, { target: { value: term } });
    fireEvent.submit(input.closest('form'));
    await settle();
  };
  const rows = root => [...(root || c).querySelectorAll('.track-row .track-name strong')].map(n => n.textContent);
  return { c, net, searches, held, section, songs, button, onTop, search, rows, title: () => c.querySelector('.content-scroll h1')?.textContent, text: () => c.querySelector('.content-scroll')?.textContent || '', note: title => section(title)?.querySelector('.section-note')?.textContent || '' };
}
async function switchTo(uid) {
  await act(async () => { env.uid = uid; env.listeners.forEach(cb => cb(uid ? 'SIGNED_IN' : 'SIGNED_OUT', uid ? { user: { id: uid, user_metadata: env.users[uid] || {} } } : null)); });
  await settle();
}

describe('a new account', () => {
  it('is asked what it likes, sees labelled starter picks and nothing claimed as personal', async () => {
    const app = await open(A);
    expect(app.section('What do you like?')).toBeTruthy();
    expect(app.text()).toContain('NOT PERSONALISED YET');
    expect(app.section('Made for you')).toBeUndefined();
    expect(app.section('Recently played')).toBeUndefined();
    expect(app.searches).toEqual([]);
  });

  it('gets music for the styles it picks, says so, and keeps them after a reload', async () => {
    const app = await open(A);
    fireEvent.click(app.button('Lo-fi'));
    fireEvent.click(app.button('Party'));
    await waitFor(() => expect(app.songs('Made for you')).toEqual(expect.arrayContaining(['Lofi House tune 0', 'Party House tune 0'])));
    expect(app.note('Made for you')).toBe('Because you chose Lo-fi and Party.');
    expect(app.c.querySelector('.home-hero').textContent).not.toContain('JUMP BACK IN');
    expect(env.users[A].music_taste).toEqual({ styles: ['Lo-fi', 'Party'], discovery: 'balanced' });
    cleanup();
    const again = await open(A);
    expect(again.button('Lo-fi').getAttribute('aria-pressed')).toBe('true');
    expect(again.button('Punjabi').getAttribute('aria-pressed')).toBe('false');
    expect(again.songs('Made for you')).toContain('Party House tune 0');
  });
});

describe('an account with favourites and history', () => {
  it('shows its own favourites and history, and new songs with the reason', async () => {
    env.db.pw_favorites = favs(A, [ARIJIT[0]]);
    env.db.pw_listening_history = plays(A, [WEEKND[0], WEEKND[0], ARIJIT[1]]);
    const app = await open(A);
    await waitFor(() => expect(app.songs('Made for you')).toContain('Arijit Singh tune 2'));
    expect(app.songs('Your favourites')).toEqual(['Arijit Singh tune 0']);
    expect(app.onTop()).toEqual(['The Weeknd tune 0', 'Arijit Singh tune 1', 'Arijit Singh tune 0']); // latest plays, once each, then likes
    expect(app.section('Played earlier')).toBeUndefined(); // nothing left that is not already on top
    const made = app.songs('Made for you');
    expect(new Set(made).size).toBe(made.length);
    ['Arijit Singh tune 0', 'Arijit Singh tune 1', 'The Weeknd tune 0'].forEach(known => expect(made).not.toContain(known));
    expect(app.note('Made for you')).toBe('Because you play or like Arijit Singh and The Weeknd, with a few artists new to you.');
    expect(app.note('Discover something new')).toBe('New music on YouTube, not based on your taste.');
    expect(app.searches.length).toBeLessThanOrEqual(3);
  });

  it('liking and unliking a song updates the favourites and the recommendations without a reload', async () => {
    env.db.pw_listening_history = plays(A, [ARIJIT[0]]);
    const app = await open(A);
    expect(app.note('Your favourites')).toContain('Tap the heart');
    const input = app.c.querySelector('.search-box input');
    fireEvent.change(input, { target: { value: 'adele songs' } });
    fireEvent.submit(input.closest('form'));
    await waitFor(() => expect(app.text()).toContain('Adele tune 3'));
    const adele = () => [...app.c.querySelectorAll('.track-row')].find(r => r.textContent.includes('Adele tune 3')).querySelector('[aria-label="Like song"]');
    fireEvent.click(adele());
    await settle();
    fireEvent.click(app.button('Home'));
    await waitFor(() => expect(app.songs('Your favourites')).toEqual(['Adele tune 3']));
    await waitFor(() => expect(app.songs('Made for you')).toContain('Adele tune 0'));
    expect(app.songs('Made for you')).not.toContain('Adele tune 3');
    fireEvent.click(app.c.querySelector('.nav-link') && app.button('See all'));
    fireEvent.click(adele());
    await settle();
    fireEvent.click(app.button('Home'));
    expect(app.songs('Your favourites')).toEqual([]);
  });

  it('keeps Home useful, and honest, when YouTube cannot be reached', async () => {
    env.db.pw_listening_history = plays(A, [ARIJIT[0], ARIJIT[1]]);
    const app = await open(A, { youtube: 'down' });
    await waitFor(() => expect(app.text()).toContain('Could not reach YouTube for new recommendations'));
    expect(app.songs('Made for you').sort()).toEqual(['Arijit Singh tune 0', 'Arijit Singh tune 1']);
    expect(app.note('Made for you')).toBe('Songs you already play or like, until new ones can be found.');
    expect(app.section('Discover something new')).toBeUndefined();
  });

  it('says when its music could not be loaded, and Try again loads it', async () => {
    env.db.pw_favorites = favs(A, [ARIJIT[0]]);
    env.fail = { pw_favorites: true, pw_listening_history: true };
    const app = await open(A);
    expect(app.text()).toContain('could not be loaded');
    env.fail = {};
    fireEvent.click(app.button('Try again'));
    await waitFor(() => expect(app.songs('Your favourites')).toEqual(['Arijit Singh tune 0']));
    expect(app.text()).not.toContain('could not be loaded');
  });
});

describe('music taste in Settings', () => {
  const openSettings = app => fireEvent.click(app.button('Settings'));

  it('changes how much new music Made for you holds, and is saved', async () => {
    env.db.pw_listening_history = plays(A, [ARIJIT[0]]);
    // Enough unknown artists for the discovery row to spare some.
    const app = await open(A);
    await waitFor(() => expect(app.songs('Made for you').filter(t => t.startsWith('Fresh'))).toHaveLength(2));
    openSettings(app);
    fireEvent.click(app.button('More new'));
    await waitFor(() => expect(app.songs('Made for you').filter(t => t.startsWith('Fresh'))).toHaveLength(3));
    fireEvent.click(app.button('Mostly familiar'));
    await waitFor(() => expect(app.songs('Made for you').filter(t => t.startsWith('Fresh'))).toHaveLength(0));
    expect(app.section('Discover something new')).toBeUndefined();
    await waitFor(() => expect(env.users[A].music_taste.discovery).toBe('familiar'));
  });

  it('quick taps all count, and a failed save goes back to the saved choice', async () => {
    const app = await open(A);
    ['Lo-fi', 'Party', 'Lo-fi', 'Acoustic'].forEach(name => fireEvent.click(app.button(name)));
    await settle();
    expect([...env.users[A].music_taste.styles].sort()).toEqual(['Acoustic', 'Party']);
    env.saveError = 'offline';
    fireEvent.click(app.button('Party'));
    await settle();
    expect(app.button('Party').getAttribute('aria-pressed')).toBe('true');
    expect(app.c.textContent).toContain('Could not save your music taste');
  });

  it('never saves one account\'s choice to another', async () => {
    const app = await open(A);
    const gate = deferred();
    env.hold.save = gate.promise;
    fireEvent.click(app.button('Lo-fi'));
    await settle();
    fireEvent.click(app.button('Party')); // waits behind the first save
    await switchTo(B);
    expect(app.button('Lo-fi').getAttribute('aria-pressed')).toBe('false');
    gate.open();
    await settle();
    expect(env.saves.every(s => s.uid === A)).toBe(true);
    expect(env.users[B]?.music_taste).toBeUndefined();
    expect(app.button('Lo-fi').getAttribute('aria-pressed')).toBe('false');
  });
});

describe('two accounts on one device', () => {
  it('each sees only its own favourites, history, taste and recommendations', async () => {
    env.db.pw_favorites = [...favs(A, [ARIJIT[0]]), ...favs(B, [WEEKND[0]])];
    env.db.pw_listening_history = [...plays(A, [ARIJIT[1]]), ...plays(B, [WEEKND[1]])];
    env.users = { [A]: { music_taste: { styles: ['Lo-fi'], discovery: 'new' } } };
    const app = await open(A);
    await waitFor(() => expect(app.songs('Made for you')).toContain('Arijit Singh tune 2'));
    await switchTo(B);
    await waitFor(() => expect(app.songs('Made for you')).toContain('The Weeknd tune 2'));
    expect(app.text()).not.toContain('Arijit');
    expect(app.text()).not.toContain('Lofi');
    expect(app.songs('Your favourites')).toEqual(['The Weeknd tune 0']);
    const personal = env.reads.filter(r => ['pw_favorites', 'pw_listening_history', 'pw_user_preferences'].includes(r.table));
    expect(personal.every(r => r.filters.some(([k, v]) => k === 'user_id' && v === r.uid))).toBe(true);
    await switchTo(null);
    expect(app.c.textContent).not.toContain('The Weeknd');
    expect(app.c.querySelector('.home-view')).toBeNull();
  });

  it('a slow answer for the old account never fills the new account\'s Home', async () => {
    env.db.pw_listening_history = [...plays(A, [ARIJIT[0]]), ...plays(B, [WEEKND[0]])];
    const slow = deferred();
    env.hold[`${A}:pw_favorites:select`] = slow.promise;
    env.db.pw_favorites = favs(A, [ADELE[0]]);
    const app = await open(A);
    await switchTo(B);
    slow.open();
    await settle();
    expect(app.text()).not.toContain('Adele');
    expect(app.text()).not.toContain('Arijit');
    expect(app.onTop()).toEqual(['The Weeknd tune 0']);
  });

  it('a slow YouTube answer for the old account is dropped', async () => {
    env.db.pw_listening_history = [...plays(A, [ARIJIT[0]]), ...plays(B, [WEEKND[0]])];
    const app = await open(B);
    app.held['arijit singh songs'] = deferred();
    await switchTo(A);
    await switchTo(B);
    app.held['arijit singh songs'].open();
    await settle();
    expect(app.songs('Made for you')).toContain('The Weeknd tune 1');
    expect(app.text()).not.toContain('Arijit');
  });

  it('a like still being saved when the account changes stays with the first account', async () => {
    env.db.pw_listening_history = [...plays(A, [ARIJIT[0]]), ...plays(B, [WEEKND[0]])];
    const app = await open(A);
    const gate = deferred();
    env.hold[`${A}:pw_favorites:upsert`] = gate.promise;
    fireEvent.click(app.c.querySelector('.track-row [aria-label="Like song"]'));
    await switchTo(B);
    gate.open();
    await settle();
    expect(env.db.pw_favorites.map(f => f.user_id)).toEqual([A]);
    expect(app.songs('Your favourites')).toEqual([]);
    expect(app.c.textContent).not.toContain('Added to Liked Songs');
  });

  it('a setting still being saved when the account changes does not change the new account\'s setting', async () => {
    env.db.pw_user_preferences = [{ user_id: A, playback_mode: 'personal', share_activity: true }, { user_id: B, playback_mode: 'personal', share_activity: true }];
    const app = await open(A);
    fireEvent.click(app.button('Settings'));
    const gate = deferred();
    env.hold[`${A}:pw_user_preferences:upsert`] = gate.promise;
    fireEvent.click(app.c.querySelector('.pw-toggle'));
    await switchTo(B);
    gate.open();
    await settle();
    fireEvent.click(app.button('Settings'));
    expect(app.c.querySelector('.pw-toggle').getAttribute('aria-checked')).toBe('true');
  });
});

describe('music from the room partner', () => {
  const seed = () => {
    env.db.pw_favorites = favs(PARTNER, [ADELE[5]]);
    env.db.pw_listening_history = [...plays(OWNER, [ARIJIT[0]]), ...plays(TESTER, [ARIJIT[0]]), ...plays(PARTNER, [ADELE[4]])];
    env.db.pw_user_preferences = [OWNER, PARTNER, TESTER, B].map(user_id => ({ user_id, playback_mode: 'personal', share_activity: true }));
  };
  const from = app => [...app.c.querySelectorAll('.section-block')].find(s => s.textContent.includes('SHARED WITH YOU'));

  it('shows only songs from playlists the partner shared, never their favourites, history or private playlists', async () => {
    seed();
    env.db.pw_personal_playlists = [playlist('shared', PARTNER, 'purplewave-private', [WEEKND[0], WEEKND[1]]), playlist('secret', PARTNER, null, [ADELE[0]]), playlist('mine', OWNER, 'purplewave-private', [ARIJIT[3]])];
    const app = await open(OWNER);
    expect([...from(app).querySelectorAll('.rail-card strong')].map(n => n.textContent)).toEqual(['The Weeknd tune 1', 'The Weeknd tune 0']);
    expect(from(app).querySelector('h2').textContent).toMatch(/^From (Cuttu|Meghudii)$/);
    expect(app.text()).not.toContain('Adele');
    expect(env.reads.some(r => r.filters.some(([, v]) => v === PARTNER))).toBe(false);
  });

  it('says nothing is shared instead of inventing songs', async () => {
    seed();
    const app = await open(OWNER);
    expect(from(app).querySelector('.section-note').textContent).toContain('Nothing shared yet');
    expect(from(app).querySelectorAll('.rail-card')).toHaveLength(0);
    expect(app.text()).not.toContain('Adele');
  });

  it('is not shown to the other room\'s member or to someone without a room', async () => {
    seed();
    env.db.pw_listening_history.push(...plays(B, [ARIJIT[0]]));
    env.db.pw_personal_playlists = [playlist('shared', PARTNER, 'purplewave-private', [WEEKND[0]])];
    const app = await open(TESTER);
    expect(from(app).textContent).toContain('From your partner');
    expect(from(app).querySelectorAll('.rail-card')).toHaveLength(0);
    await switchTo(B);
    expect(from(app)).toBeUndefined();
    expect(app.text()).not.toContain('The Weeknd');
  });
});

describe('Search', () => {
  const YELLOW = ['Coldplay - Yellow (Official Video)', 'Yellow (Live)', 'Yellow'];

  it('sets repeat uploads apart, keeps live versions and covers, and can show everything', async () => {
    const app = await open(A);
    await app.search('yellow');
    expect(app.rows()).toEqual(YELLOW);
    expect(app.text()).toContain('3 songs from YouTube');
    fireEvent.click(app.button('Show 1 other upload of these songs'));
    expect(app.rows()).toEqual([...YELLOW, 'Yellow (Lyrics)']);
  });

  it('says it is searching, then that nothing matched', async () => {
    const app = await open(A);
    app.held['no such song'] = deferred();
    await app.search('no such song');
    expect(app.c.querySelector('.home-greeting p').textContent).toBe('Searching YouTube...');
    app.held['no such song'].open();
    await settle();
    expect(app.text()).toContain('No results found');
    expect(app.c.querySelector('.home-greeting p').textContent).toBe('Nothing on YouTube matched.');
  });

  it('finds the account\'s own songs even when YouTube is down, and only its own', async () => {
    env.db.pw_favorites = [...favs(A, [ADELE[0]]), ...favs(B, [ADELE[1]])];
    env.db.pw_listening_history = plays(A, [ADELE[2], ARIJIT[0]]);
    const app = await open(A, { youtube: 'down' });
    await app.search('adele TUNE');
    expect(app.text()).toContain('Could not reach YouTube');
    expect(app.rows(app.section('In your library'))).toEqual(['Adele tune 0', 'Adele tune 2']);
  });

  it('comes back after a reload without another YouTube request, for that account only', async () => {
    let app = await open(A);
    await app.search('yellow');
    await act(async () => { window.dispatchEvent(new Event('pagehide')); });
    cleanup();
    app = await open(A);
    expect(app.title()).toContain('yellow');
    expect(app.rows()).toEqual(YELLOW);
    expect(app.searches).toEqual([]);
    await switchTo(B);
    expect(app.c.textContent).not.toContain('Yellow');
    expect(app.c.querySelector('.search-box input').value).toBe('');
  });

  it('an artist Home already looked up opens without spending another search', async () => {
    env.db.pw_listening_history = plays(A, [ARIJIT[0]]);
    const app = await open(A);
    await waitFor(() => expect(app.searches).toContain('arijit singh songs'));
    const before = app.searches.length;
    fireEvent.click(app.c.querySelector('.artist-chip'));
    await settle();
    expect(app.rows()).toContain('Arijit Singh tune 3');
    expect(app.searches).toHaveLength(before);
  });
});

describe('moving around', () => {
  const back = () => act(async () => { window.history.back(); await new Promise(r => setTimeout(r, 40)); });

  it('Back goes to the page before, with the search still there', async () => {
    const app = await open(A);
    await app.search('yellow');
    fireEvent.click(app.button('Explore'));
    expect(app.title()).toBe('Explore');
    await back();
    expect(app.rows()).toHaveLength(3);
    await back();
    expect(app.title()).toMatch(/^Good /);
  });

  it('Back never opens a page of the account that was signed in before', async () => {
    env.db.pw_personal_playlists = [playlist('private', A, null, [ADELE[0]])];
    const app = await open(A);
    fireEvent.click([...app.c.querySelectorAll('.playlist-nav .nav-link')][0]);
    fireEvent.click(app.button('Explore'));
    await switchTo(B);
    await back();
    expect(app.c.textContent).not.toContain('Adele tune');
    expect(app.title()).toMatch(/^Good /);
  });
});

describe('mixes', () => {
  const mixRows = app => app.rows(app.c.querySelector('.library-view'));

  it('open from Home with known and new songs, say why, and reuse Home\'s search', async () => {
    env.db.pw_favorites = favs(A, [ARIJIT[0]]);
    env.db.pw_listening_history = plays(A, [ARIJIT[1]]);
    const app = await open(A);
    await waitFor(() => expect(app.button('Arijit Singh mix')).toBeTruthy());
    const before = app.searches.length;
    fireEvent.click(app.button('Arijit Singh mix'));
    await settle();
    expect(app.title()).toBe('Arijit Singh mix');
    expect(app.c.querySelector('.top-greeting strong').textContent).toBe('Arijit Singh mix');
    expect(app.c.textContent).not.toContain('mix:'); // the page's internal name
    expect(app.text()).toContain('Because you play or like Arijit Singh.');
    expect([...mixRows(app)].sort()).toEqual(ARIJIT.map(t => t.title)); // each once
    expect(app.searches).toHaveLength(before);
    expect(app.c.querySelector('.player-track strong').textContent).not.toContain('Arijit'); // opening does not play
    fireEvent.click(app.button('Play all'));
    expect(app.c.querySelector('.player-track strong').textContent).toBe(mixRows(app)[0]);
  });

  it('without YouTube hold only known songs and say so; Try again completes them', async () => {
    env.db.pw_listening_history = plays(A, [ARIJIT[0], ARIJIT[1]]);
    const app = await open(A, { youtube: 'down' });
    fireEvent.click(app.button('Arijit Singh mix'));
    await settle();
    expect(app.text()).toContain('this mix has only songs you know');
    expect(mixRows(app)).toHaveLength(2);
    app.net.youtube = 'ok';
    fireEvent.click(app.button('Try again'));
    await waitFor(() => expect(mixRows(app)).toHaveLength(6));
  });

  it('are not offered to a new account', async () => {
    expect((await open(A)).section('Your mixes')).toBeUndefined();
  });
});

describe('when YouTube stops answering', () => {
  it('Home shows its earlier picks and says so', async () => {
    env.db.pw_listening_history = plays(A, [ARIJIT[0]]);
    const app = await open(A);
    await waitFor(() => expect(app.songs('Made for you')).toContain('Arijit Singh tune 1'));
    cleanup();
    vi.setSystemTime(new Date(2026, 11, 22, 23, 50)); // the same day, but past the 12 hour cache
    localStorage.setItem('pw-rec-search-cache-v1', localStorage.getItem('pw-rec-search-cache-v1').replace(/"at":\d+/g, '"at":1'));
    const later = await open(A, { youtube: 'down' });
    await waitFor(() => expect(later.text()).toContain('some picks are from earlier'));
    expect(later.songs('Made for you')).toContain('Arijit Singh tune 1');
  });
});

describe('song actions and Library', () => {
  it('a song card on Home can be liked, queued and added to a playlist without playing it', async () => {
    env.db.pw_listening_history = plays(A, [ARIJIT[0]]);
    env.db.pw_personal_playlists = [playlist('Evening', A, null, [])];
    const app = await open(A);
    await waitFor(() => expect(app.songs('Made for you')).toContain('Arijit Singh tune 1'));
    const playing = () => app.c.querySelector('.player-track strong').textContent;
    const before = playing();
    const menu = async item => {
      fireEvent.click(app.section('Made for you').querySelector('[aria-label="More options for Arijit Singh tune 1"]'));
      fireEvent.click(app.button(item));
      await settle();
    };
    await menu('Add to queue');
    expect(app.c.textContent).toContain('Added to queue');
    await menu('Add to queue');
    expect(app.c.textContent).toContain('Moved to the end of the queue');
    await menu('Add to playlist');
    fireEvent.click(app.button('Evening', app.c.querySelector('.playlist-picker')));
    await settle();
    expect(app.c.textContent).toContain('Added to Evening');
    await menu('Add to playlist');
    fireEvent.click(app.button('Evening', app.c.querySelector('.playlist-picker')));
    await settle();
    expect(app.c.textContent).toContain('Already in Evening');
    await menu('Add to Liked Songs');
    expect(env.db.pw_favorites.map(f => [f.user_id, f.video_id])).toEqual([[A, ARIJIT[1].id]]);
    expect(playing()).toBe(before);
  });

  it('Liked Songs says it is loading, not that it is empty, and offers a retry when loading failed', async () => {
    const gate = deferred();
    env.hold[`${A}:pw_favorites:select`] = gate.promise;
    env.fail = { pw_favorites: true };
    const app = await open(A);
    fireEvent.click(app.c.querySelectorAll('.sidebar nav')[1].querySelector('button'));
    expect(app.text()).toContain('Loading your music');
    expect(app.text()).not.toContain('0 songs');
    gate.open();
    await settle();
    expect(app.text()).toContain('could not be loaded');
    expect(app.text()).not.toContain('No liked songs yet');
    env.fail = {}; env.hold = {};
    fireEvent.click(app.button('Try again'));
    await waitFor(() => expect(app.text()).toContain('No liked songs yet'));
  });
});
