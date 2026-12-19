import React from 'react';
import { render, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The Together tests use a production room member, so point the room allowlist at production.
vi.stubEnv('VITE_SUPABASE_URL', 'https://lilwdyxusazhmdijhxzc.supabase.co');
vi.stubEnv('VITE_YOUTUBE_API_KEY', 'test-key');

const ROOM_MEMBER = '0f86bdcd-85bd-4f55-b91f-443ed3a5ef7b';
const DEMO_TITLES = ['Shape of You', 'Blinding Lights', 'Levitating', 'Despacito', 'Perfect', 'Roar', 'Hello', 'Uptown Funk'];
const song = (id, title, artist) => ({ id: id.padEnd(11, 'x'), title, artist });
const A1 = song('a1', 'Tum Hi Ho', 'Arijit Singh'), A2 = song('a2', 'Channa Mereya', 'Arijit Singh'), A3 = song('a3', 'Kesariya', 'Arijit Singh');
const W1 = song('w1', 'Save Your Tears', 'The Weeknd'), W2 = song('w2', 'Starboy', 'The Weeknd');
const C1 = song('c1', 'Some Cover', 'Random Covers');
// What the fake YouTube search returns for each query (lower case).
const SEARCHES = { arijit: [A1, A2, C1], 'arijit singh songs': [A1, A2, A3], 'the weeknd songs': [W1, W2], 'random covers songs': [C1] };

const state = vi.hoisted(() => ({ mode: 'personal', userId: null, history: {}, favorites: {}, rpcCalls: [], roomHandler: null, filters: [], inserts: [] }));

vi.mock('./supabaseClient', () => {
  const from = (table) => {
    if (table === 'pw_provider_settings') return { select: async () => ({ data: [{ provider_id: 'youtube', enabled: true }], error: null }) };
    const rows = table === 'pw_listening_history' ? state.history[state.userId] || []
      : table === 'pw_favorites' ? state.favorites[state.userId] || [] : [];
    const prefs = table === 'pw_user_preferences' ? { playback_mode: state.mode, share_activity: false } : null;
    const query = new Proxy({}, { get: (_, key) => {
      if (key === 'then') return resolve => resolve({ data: rows, error: null });
      if (key === 'maybeSingle' || key === 'single') return async () => ({ data: prefs, error: null });
      if (key === 'insert') return row => { state.inserts.push({ table, row }); return query; };
      if (key === 'eq') return (column, value) => { state.filters.push({ table, column, value }); return query; };
      return () => query;
    } });
    return query;
  };
  const channel = { on: (type, _filter, handler) => { if (type === 'postgres_changes') state.roomHandler = handler; return channel; }, subscribe: () => channel, track: async () => {}, send: async () => {}, presenceState: () => ({}) };
  return { supabase: {
    auth: { getSession: async () => ({ data: { session: { user: { id: state.userId } } } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
    from, channel: () => channel, removeChannel: () => {}, rpc: async (name, args) => { state.rpcCalls.push({ name, args }); return { data: null, error: null }; },
  } };
});
const { default: App } = await import('./App.jsx');

afterEach(() => {
  cleanup(); localStorage.clear(); vi.unstubAllGlobals(); delete window.YT;
  Object.assign(state, { mode: 'personal', userId: null, history: {}, favorites: {}, rpcCalls: [], roomHandler: null, filters: [], inserts: [] });
});

const settle = (ms = 0) => act(async () => { await new Promise(r => setTimeout(r, ms)); });
const historyRows = tracks => tracks.map((t, i) => ({ video_id: t.id, title: t.title, artist: t.artist, thumbnail: '', played_at: new Date(Date.now() - i * 60000).toISOString() }));

async function open({ userId = 'user-a' } = {}) {
  state.userId = userId;
  const yt = { videoId: null, loads: [] };
  const player = {
    loadVideoById: ({ videoId }) => { yt.videoId = videoId; yt.loads.push(videoId); }, cueVideoById: ({ videoId }) => { yt.videoId = videoId; },
    getVideoData: () => ({ video_id: yt.videoId }), getCurrentTime: () => 0, getDuration: () => 0, getPlayerState: () => 1,
    playVideo() {}, pauseVideo() {}, seekTo() {}, setVolume() {}, mute() {}, unMute() {}, destroy() {},
  };
  yt.searches = [];
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const q = new URL(String(url)).searchParams.get('q')?.toLowerCase();
    if (q) yt.searches.push(q);
    const items = (SEARCHES[q] || []).map(t => ({ id: { videoId: t.id }, snippet: { title: t.title, channelTitle: t.artist, thumbnails: {} } }));
    return { ok: true, json: async () => ({ items }) };
  }));
  window.YT = { PlayerState: { ENDED: 0, PLAYING: 1, PAUSED: 2 }, Player: function Player(_, options) { yt.events = options.events; return player; } };
  const { container } = render(<App />);
  await waitFor(() => expect(yt.events).toBeDefined());
  act(() => yt.events.onReady({ target: player }));
  await settle();
  const text = () => container.textContent;
  const title = () => container.querySelector('.player-bar .player-track strong').textContent;
  const control = label => fireEvent.click(container.querySelector(`.player-bar [aria-label="${label}"]`));
  const search = async term => {
    const input = container.querySelector('.search-box input');
    fireEvent.change(input, { target: { value: term } });
    fireEvent.submit(input.closest('form'));
    await waitFor(() => expect(container.querySelectorAll('.track-row').length).toBeGreaterThan(0));
  };
  const rowFor = name => [...container.querySelectorAll('.track-row')].find(r => r.querySelector('.track-name strong')?.textContent === name);
  const playRow = name => fireEvent.click(rowFor(name).querySelector('.track-name'));
  const queueRow = name => fireEvent.click(rowFor(name).querySelector('[aria-label="Add to queue"]'));
  const end = () => act(() => yt.events.onStateChange({ data: 0, target: player }));
  // A late ENDED that YouTube sends again for a song that has already been replaced.
  const endAgain = videoId => act(() => yt.events.onStateChange({ data: 0, target: { ...player, getVideoData: () => ({ video_id: videoId }) } }));
  const fail = code => act(() => yt.events.onError({ data: code, target: player }));
  return { container, yt, text, title, search, playRow, queueRow, end, endAgain, fail, next: () => control('Next'), previous: () => control('Previous'), toggle: control };
}

describe('queue and Next', () => {
  it('a search result becomes the current song, and Next plays a related song, not a demo song', async () => {
    const app = await open();
    await app.search('arijit');
    app.playRow('Tum Hi Ho');
    expect(app.title()).toBe('Tum Hi Ho');
    app.next();
    expect(app.title()).toBe('Channa Mereya'); // same artist ranks first
    expect(DEMO_TITLES).not.toContain(app.title());
  });

  it('manual queue entries play first, then recommendations continue', async () => {
    const app = await open();
    await app.search('arijit');
    app.playRow('Tum Hi Ho');
    app.queueRow('Some Cover');
    app.next();
    expect(app.title()).toBe('Some Cover');
    app.next();
    expect(app.title()).toBe('Channa Mereya');
    expect(DEMO_TITLES).not.toContain(app.title());
  });

  it('Previous returns to the song before, and Next then goes forward again', async () => {
    const app = await open();
    await app.search('arijit');
    app.playRow('Tum Hi Ho');
    app.next();
    app.previous();
    expect(app.title()).toBe('Tum Hi Ho');
    app.next();
    expect(app.title()).toBe('Channa Mereya');
  });

  it('Repeat plays the same song again when it ends', async () => {
    const app = await open();
    await app.search('arijit');
    app.playRow('Tum Hi Ho');
    app.toggle('Repeat');
    const loads = app.yt.loads.length;
    app.end();
    expect(app.title()).toBe('Tum Hi Ho');
    expect(app.yt.loads.length).toBe(loads + 1);
  });

  it('shuffle chooses a valid song other than the current one', async () => {
    const app = await open();
    await app.search('arijit');
    app.playRow('Tum Hi Ho');
    app.toggle('Shuffle');
    app.next();
    expect(['Channa Mereya', 'Some Cover', 'Kesariya']).toContain(app.title());
  });

  it('a recommended song YouTube cannot play is skipped', async () => {
    const app = await open();
    await app.search('arijit');
    app.playRow('Tum Hi Ho');
    app.next();
    expect(app.title()).toBe('Channa Mereya');
    app.fail(150);
    expect(app.title()).not.toBe('Channa Mereya');
    expect(app.title()).not.toBe('Tum Hi Ho');
    expect(app.text()).toContain('Skipped a song YouTube cannot play here');
  });

  it('a song the user chose is not skipped on error; the error is shown', async () => {
    const app = await open();
    await app.search('arijit');
    app.playRow('Tum Hi Ho');
    app.fail(150);
    expect(app.title()).toBe('Tum Hi Ho');
  });

  it('duplicate ENDED events advance only once', async () => {
    const app = await open();
    await app.search('arijit');
    app.playRow('Tum Hi Ho');
    app.end();
    app.endAgain(A1.id);
    expect(app.title()).toBe('Channa Mereya');
  });

  it('with nothing related at hand, Next searches for the current artist instead of a demo song', async () => {
    const app = await open();
    await app.search('arijit');
    app.playRow('Some Cover'); // the other results are by another artist
    app.queueRow('Tum Hi Ho');
    app.next(); // queued song
    expect(app.title()).toBe('Tum Hi Ho');
    await waitFor(() => expect(app.yt.searches).toContain('arijit singh songs'));
    app.next();
    await waitFor(() => expect(['Channa Mereya', 'Kesariya']).toContain(app.title()));
  });

  it('a queued song does not repeat, and the queue panel lists it with a recommended next song', async () => {
    const app = await open();
    await app.search('arijit');
    app.playRow('Tum Hi Ho');
    app.queueRow('Some Cover');
    app.queueRow('Some Cover');
    fireEvent.click(app.container.querySelector('.player-bar [aria-label="Queue"]'));
    expect(app.container.querySelectorAll('.queue-panel .queue-entry')).toHaveLength(1);
    fireEvent.click(app.container.querySelector('[aria-label="Remove Some Cover from queue"]'));
    expect(app.container.querySelector('.queue-panel').textContent).toContain('RECOMMENDED NEXT');
  });
});

describe('personal home screen', () => {
  it('user A sees recommendations from their own history', async () => {
    state.history['user-a'] = historyRows([A1, A1]);
    const app = await open({ userId: 'user-a' });
    await waitFor(() => expect(app.text()).toContain('Channa Mereya'));
    expect(app.text()).toContain('Made for you');
    expect(app.text()).not.toContain('Starter picks');
    expect(app.text()).not.toContain('Starboy');
    expect(state.filters.filter(f => f.table === 'pw_listening_history').every(f => f.column === 'user_id' && f.value === 'user-a')).toBe(true);
  });

  it('user B with different listening gets different recommendations', async () => {
    state.history['user-a'] = historyRows([A1]);
    state.history['user-b'] = historyRows([W1, W1]);
    const app = await open({ userId: 'user-b' });
    await waitFor(() => expect(app.text()).toContain('Starboy'));
    expect(app.text()).not.toContain('Channa Mereya');
  });

  it('favourite artists shape the home screen', async () => {
    state.favorites['user-a'] = [{ video_id: W1.id, title: W1.title, artist: W1.artist, thumbnail: '' }];
    state.history['user-a'] = historyRows([A1]);
    const app = await open();
    await waitFor(() => expect(app.text()).toContain('Starboy'));
    expect(app.container.querySelector('.pw-chip').textContent).toBe('The Weeknd');
  });

  it('empty history shows clearly labelled starter picks, never "Made for you"', async () => {
    const app = await open();
    expect(app.text()).toContain('NOT PERSONALISED YET');
    expect(app.text()).toContain('Starter picks');
    expect(app.text()).not.toContain('Made for you');
  });

  it('opening the app records nothing; playing a song records it once', async () => {
    const app = await open();
    await settle();
    const history = () => state.inserts.filter(i => i.table === 'pw_listening_history');
    expect(history()).toHaveLength(0);
    await app.search('arijit');
    app.playRow('Tum Hi Ho');
    await settle();
    expect(history().map(i => [i.row.video_id, i.row.user_id])).toEqual([[A1.id, 'user-a']]);
  });

  it('starter picks and unknown shared songs in old history are not treated as taste', async () => {
    state.history['user-a'] = historyRows([{ id: 'JGwWNGJdvx8', title: 'Shape of You', artist: 'Ed Sheeran' }, { id: 'zzzzzzzzzzz', title: 'Shared YouTube song', artist: 'PurpleWave Together' }]);
    const app = await open();
    expect(app.text()).toContain('Starter picks');
    expect(app.text()).not.toContain('Your favourite artists');
  });

  it('new listening updates the recommendations', async () => {
    state.history['user-a'] = historyRows([A1]);
    const app = await open();
    await waitFor(() => expect(app.text()).toContain('Channa Mereya'));
    await app.search('the weeknd songs');
    app.playRow('Save Your Tears');
    await settle();
    fireEvent.click([...app.container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Home'));
    await waitFor(() => expect(app.text()).toContain('BECAUSE YOU LISTENED TO'));
    const because = [...app.container.querySelectorAll('.section-block')].find(s => s.textContent.includes('BECAUSE YOU LISTENED TO'));
    expect(because.querySelector('h2').textContent).toBe('Save Your Tears');
    expect(because.textContent).toContain('Starboy');
  });
});

describe('Together Mode', () => {
  const row = (fields) => ({ id: 'purplewave-private', playback_position: 0, is_playing: true, command_type: 'track', updated_at: new Date().toISOString(), ...fields });
  const trackCommands = () => state.rpcCalls.filter(c => c.name === 'pw_publish_room_command' && c.args.p_command_type === 'track');

  async function openRoom() {
    state.mode = 'together';
    const app = await open({ userId: ROOM_MEMBER });
    await waitFor(() => expect(state.roomHandler).toBeTypeOf('function'));
    act(() => state.roomHandler({ new: row({ current_video_id: C1.id, command_seq: 1, command_id: 'r1', command_by: 'someone-else', is_playing: false }) }));
    await settle();
    await app.search('arijit');
    app.playRow('Tum Hi Ho');
    await settle();
    return app;
  }

  it('only the controller advances the shared queue, once per duplicate ENDED', async () => {
    const app = await openRoom();
    act(() => state.roomHandler({ new: row({ current_video_id: A1.id, command_seq: 2, command_id: 'mine-2', command_by: ROOM_MEMBER }) }));
    await settle();
    const before = trackCommands().length;
    app.end();
    app.endAgain(A1.id);
    app.end(); // and one for the new song before any room echo
    await settle();
    expect(trackCommands().length).toBe(before + 1);
    expect(trackCommands().at(-1).args.p_video_id).toBe(A2.id);
  });

  it('a member who is not the controller does not choose a next song', async () => {
    const app = await openRoom();
    act(() => state.roomHandler({ new: row({ current_video_id: A1.id, command_seq: 2, command_id: 'other-2', command_by: 'someone-else' }) }));
    await settle();
    const before = trackCommands().length;
    app.end();
    await settle();
    expect(trackCommands().length).toBe(before);
    expect(app.title()).toBe('Tum Hi Ho');
  });

  it('the other device plays the song the controller chose', async () => {
    const app = await openRoom();
    act(() => state.roomHandler({ new: row({ current_video_id: A2.id, command_seq: 3, command_id: 'ctrl-3', command_by: 'controller' }) }));
    await settle();
    expect(app.yt.videoId).toBe(A2.id);
    expect(app.title()).toBe('Channa Mereya'); // known from this device's own results
  });
});

describe('Explore and Search', () => {
  it('a mood tile searches YouTube and shows the top result and song list', async () => {
    SEARCHES['lofi songs'] = [A1, A2];
    const app = await open();
    fireEvent.click([...app.container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Explore'));
    fireEvent.click([...app.container.querySelectorAll('.mood-tile')].find(b => b.textContent === 'Lo-fi'));
    await waitFor(() => expect(app.container.querySelectorAll('.track-row')).toHaveLength(2));
    expect(app.yt.searches).toContain('lofi songs');
    expect(app.container.querySelector('h1').textContent).toContain('lofi songs');
    expect(app.container.querySelector('.top-result .home-hero-title').textContent).toBe('Tum Hi Ho');
    fireEvent.click(app.container.querySelector('.top-result .primary-button'));
    expect(app.title()).toBe('Tum Hi Ho');
  });
});
