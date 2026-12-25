import React from 'react';
import { render, fireEvent, act } from '@testing-library/react';
import { vi } from 'vitest';

// Phase 6 test harness: two separate copies of the app, each with its own account, YouTube player and
// network, talking to one simulated room server. Everything runs on fake timers, so message delays,
// losses and minutes of playback are exact and fast. Nothing here contacts Supabase or YouTube.
// Vitest's own 5 s limit counts real time: minutes of simulated playback came near it, and on a busy computer
// went over it. That test then ran on in the background and broke every test after it. Nothing is asserted in
// real time, so a longer limit hides nothing.
vi.setConfig({ testTimeout: 30000 });
export const OWNER = '221500ab-9ba4-494b-8de0-77fbdd19d1c0';
export const PARTNER = 'c90f60e2-fd86-4f6c-93cc-d2d7ec31f8c1';
export const ROOM = 'purplewave-private';
export const SONGS = [1, 2, 3, 4, 5, 6].map(n => ({ id: `song000000${n}`, title: `Song ${n}`, artist: 'Test Artist' }));
const [S1] = SONGS;
const COMMAND_TYPES = ['track', 'play_pause', 'seek', 'playback'];
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

let world;
export const getWorld = () => world;

// The room table and pw_publish_room_command, with the same checks as the function on Test_purplewave.
function createServer(room, clockAheadMs) {
  const now = () => Date.now() + clockAheadMs;
  const row = { id: ROOM, current_video_id: null, playback_position: 0, is_playing: false, command_seq: 0, command_id: null, command_by: null, command_type: null, updated_at: new Date(now()).toISOString(), queue_rev: 0, ...room };
  const commands = [];
  const entries = []; // pw_shared_queue, with the entries that were played or removed
  const waiting = () => entries.filter(e => !e.ended);
  const tell = () => Object.values(world.devices).forEach(d => d.receive({ ...row }));
  return {
    row, commands, now, entries,
    songs: () => waiting().map(e => e.title),
    withQueue: () => ({ ...row, pw_shared_queue: waiting().map(({ id, added_by, video_id, title, artist }) => ({ id, added_by, video_id, title, artist })) }),
    // pw_add_to_room_queue and pw_remove_from_room_queue, with the rules that the SQL test checks on Test_purplewave.
    changeQueue(userId, fn, a) {
      const refuse = message => ({ data: null, error: { message, code: '42501' } });
      if (![OWNER, PARTNER].includes(userId)) return refuse('Unauthorized PurpleWave account');
      if (a.p_room_id !== ROOM) return refuse('Invalid room ID');
      if (fn === 'pw_add_to_room_queue') {
        if (entries.some(e => e.request_id === a.p_request_id)) return { data: 'repeat', error: null };
        if (waiting().some(e => e.video_id === a.p_video_id)) return { data: 'already', error: null };
        entries.push({ id: entries.length + 1, added_by: userId, request_id: a.p_request_id, video_id: a.p_video_id, title: a.p_title, artist: a.p_artist });
      } else {
        const entry = waiting().find(e => e.id === a.p_entry_id);
        if (!entry) return { data: 'gone', error: null };
        if (entry.added_by !== userId) return refuse('Only the member who added a song can remove it');
        entry.ended = true;
      }
      row.queue_rev += 1;
      tell();
      return { data: fn === 'pw_add_to_room_queue' ? 'added' : 'removed', error: null };
    },
    canRead: userId => [OWNER, PARTNER].includes(userId),
    // The private presence channel: who is there, told to everyone who has joined it.
    presence: {},
    tellPresence() { Object.values(world.devices).forEach(d => setTimeout(() => act(() => { if (d.net.online) d.onPresence?.(); }), 60)); },
    publish(userId, a) {
      const refuse = message => ({ data: null, error: { message } });
      if (![OWNER, PARTNER].includes(userId)) return refuse('Unauthorized PurpleWave account');
      if (a.p_room_id !== ROOM) return refuse('Invalid room ID');
      if (!COMMAND_TYPES.includes(a.p_command_type)) return refuse('Invalid command type');
      if (a.p_queue_entry_id && !waiting().some(e => e.id === a.p_queue_entry_id && e.video_id === a.p_video_id)) return { data: null, error: { message: 'Queue entry is gone', code: 'PW001' } };
      if (a.p_command_type === 'track') waiting().filter(e => e.video_id === a.p_video_id).forEach(e => { e.ended = true; row.queue_rev += 1; });
      Object.assign(row, { current_video_id: a.p_video_id, playback_position: a.p_position, is_playing: a.p_is_playing, command_id: a.p_command_id,
        command_type: a.p_command_type, command_by: userId, command_seq: row.command_seq + 1, updated_at: new Date(now()).toISOString() });
      commands.push({ ...row });
      Object.values(world.devices).forEach(d => d.receive({ ...row }));
      return { data: [{ ...row }], error: null };
    },
  };
}

// Behaves like the IFrame player where sync depends on it: loading and seeking buffer first, a seek
// before the first PLAYING restarts from 0:00, and the clock only runs while PLAYING.
class FakePlayer {
  constructor(events, videoId, net) { Object.assign(this, { events, id: videoId, net, state: -1, base: 0, since: 0, log: [], timer: null, want: false, duration: 200 }); }
  position() { return Math.min(this.duration, this.state === 1 ? this.base + (Date.now() - this.since) / 1000 : this.base); }
  set(state) {
    this.base = this.position(); this.since = Date.now(); this.state = state; clearTimeout(this.endTimer); if (state === 1) this.started = true;
    if (state === 1) this.endTimer = setTimeout(() => this.set(0), (this.duration - this.base) * 1000);
    setTimeout(() => this.events.onStateChange({ data: state, target: this }), 5);
  }
  buffer(ms) { this.set(3); clearTimeout(this.timer); this.timer = setTimeout(() => this.set(this.want ? 1 : 2), ms); }
  open(kind, videoId, startSeconds = 0) { this.log.push([kind, videoId, startSeconds]); clearTimeout(this.timer); clearTimeout(this.endTimer); this.state = -1; this.id = videoId; this.base = startSeconds; this.started = false; }
  loadVideoById({ videoId, startSeconds }) { this.open('load', videoId, startSeconds); this.want = true; this.buffer(this.net.loadMs); }
  cueVideoById({ videoId, startSeconds }) { this.open('cue', videoId, startSeconds); this.want = false; this.set(5); }
  playVideo() { this.want = true; if (this.state === 5 || this.state === -1) this.buffer(this.net.loadMs); else if (this.state === 2) this.set(1); }
  pauseVideo() { this.want = false; if (this.state === 1) { this.log.push(['pause']); this.set(2); } }
  seekTo(seconds) {
    this.log.push(['seek', seconds]);
    this.base = this.started ? seconds : 0; this.since = Date.now();
    if (this.state === 1 || this.state === 0) { this.want = true; this.base = seconds; this.state = 3; this.buffer(this.net.seekMs); this.base = seconds; }
  }
  stall(ms) { this.buffer(ms); }
  getVideoData() { const song = this.net.titles && this.state === 1 && SONGS.find(s => s.id === this.id); return { video_id: this.id, title: song ? song.title : '', author: song ? song.artist : '' }; }
  getCurrentTime() { return this.position(); }
  getDuration() { return this.duration; }
  getPlayerState() { return this.state; }
  setVolume() {} mute() {} unMute() {}
  destroy() { clearTimeout(this.timer); clearTimeout(this.endTimer); this.destroyed = true; }
}

function createDevice(name, userId, options = {}) {
  const net = { online: true, live: false, hold: false, drop: false, requestMs: 40, answerMs: 40, eventMs: 60, readMs: 40, loadMs: 600, seekMs: 300, playerReadyMs: 30,
    requestDelays: [], answerDelays: [], eventDelays: [], readDelays: [], ...options };
  const device = {
    name, userId, net, inbox: [], statuses: null, handler: null, rpc: [], reads: [], presence: {},
    deliver(row) { act(() => { device.handler?.({ new: row }); }); },
    receive(row) {
      if (!net.live || !net.online || net.drop) return;
      if (net.hold) { device.inbox.push(row); return; }
      setTimeout(() => device.handler?.({ new: row }), net.eventDelays.shift() ?? net.eventMs);
    },
    // Hand over the held messages in the given order (default: as sent).
    release(order) { const rows = order ? order.map(i => device.inbox[i]) : [...device.inbox]; device.inbox = []; rows.forEach(r => device.deliver(r)); },
    disconnect() { net.online = false; net.live = false; device.leaveRoom(); act(() => { device.statuses?.('CHANNEL_ERROR'); device.presenceStatus?.('CHANNEL_ERROR'); }); },
    reconnect() { net.online = true; net.live = true; act(() => { device.statuses?.('SUBSCRIBED'); device.presenceStatus?.('SUBSCRIBED'); }); world.server.tellPresence(); },
    leaveRoom() { delete world.server.presence[name]; world.server.tellPresence(); },
  };
  return device;
}

function clientFor(name) {
  const dev = () => world.devices[name];
  const from = table => {
    if (table === 'pw_provider_settings') return { select: async () => ({ data: [{ provider_id: 'youtube', enabled: true }], error: null }) };
    let columns = '*';
    const single = async () => {
      if (table === 'pw_user_preferences') return { data: { playback_mode: dev().mode || 'together', share_activity: false }, error: null };
      if (table !== 'pw_room') return { data: null, error: null };
      const d = dev(); const sentAt = Date.now();
      if (!d.net.online) return { data: null, error: { message: 'TypeError: Failed to fetch' } };
      const queue = columns.includes('pw_shared_queue');
      d.reads.push(queue ? 'queue' : 'room');
      if (queue && d.net.failQueue) return { data: null, error: { message: 'upstream error' } };
      const data = world.server.canRead(d.userId) ? (queue ? world.server.withQueue() : { ...world.server.row }) : null;
      const serverDate = world.server.now();
      await wait(d.net.readDelays.shift() ?? d.net.readMs);
      // What supabaseClient.js does with the Date header (whole seconds) of every answer.
      apps[name].serverClock?.observe(Math.floor(serverDate / 1000) * 1000, sentAt, Date.now(), 1000);
      return { data, error: null };
    };
    const query = new Proxy({}, { get: (_, key) => {
      if (key === 'then') return resolve => resolve({ data: [], error: null });
      if (key === 'maybeSingle' || key === 'single') return single;
      return arg => { if (key === 'select') columns = arg; return query; };
    } });
    return query;
  };
  return {
    auth: { getSession: async () => ({ data: { session: dev().userId ? { user: { id: dev().userId } } : null } }), onAuthStateChange: cb => { dev().signIn = userId => act(() => { dev().userId = userId; cb('SIGNED_IN', userId ? { user: { id: userId } } : null); }); return { data: { subscription: { unsubscribe() {} } } }; } },
    from,
    removeChannel: ch => { if (ch.room) { dev().net.live = false; dev().handler = null; dev().statuses = null; } else { dev().presenceStatus = null; dev().onPresence = null; dev().leaveRoom(); } },
    channel: topic => {
      const d = dev(); const ch = { room: !topic.startsWith('pw-presence'), presenceState: () => ({}), track: async () => {}, send: async () => {} };
      ch.on = (type, _filter, handler) => { if (type === 'postgres_changes') { d.handler = handler; d.filter = _filter; } if (type === 'presence') ch.told = handler; return ch; };
      if (!ch.room) {
        ch.presenceState = () => Object.values(world.server.presence).reduce((all, { userId, meta }) => ({ ...all, [userId]: [...(all[userId] || []), meta] }), {});
        ch.track = async meta => { world.server.presence[name] = { userId: d.userId, meta }; world.server.tellPresence(); };
        ch.untrack = async () => d.leaveRoom();
      }
      ch.subscribe = cb => { if (ch.room) { d.subscribed = (d.subscribed || 0) + 1; d.statuses = cb; setTimeout(() => { if (d.statuses !== cb || !d.net.online) return; d.net.live = true; cb('SUBSCRIBED'); }, 20); } else { d.presenceStatus = cb; d.onPresence = () => ch.told?.(); setTimeout(() => { if (d.presenceStatus !== cb || !d.net.online) return; act(() => cb('SUBSCRIBED')); world.server.tellPresence(); }, 20); } return ch; };
      return ch;
    },
    rpc: async (fn, args) => {
      const d = dev(); d.rpc.push({ fn, args });
      if (!d.net.online) { await wait(d.net.requestMs); return { data: null, error: { message: 'TypeError: Failed to fetch' } }; }
      await wait(d.net.requestDelays.shift() ?? d.net.requestMs);
      if (d.net.failNext) { d.net.failNext = false; return { data: null, error: { message: 'upstream error' } }; }
      const answer = fn === 'pw_publish_room_command' ? world.server.publish(d.userId, args) : world.server.changeQueue(d.userId, fn, args);
      await wait(d.net.answerDelays.shift() ?? d.net.answerMs);
      if (d.net.loseAnswer) { d.net.loseAnswer = false; return { data: null, error: { message: 'TypeError: Failed to fetch', code: '' } }; }
      return answer;
    },
  };
}

// Each participant gets its own instance of every app module, as two real devices do.
const apps = {};
export async function loadApps() {
  for (const name of ['A', 'B']) {
    vi.resetModules();
    vi.doMock('./supabaseClient', () => ({ supabase: clientFor(name) }));
    const together = await import('./togetherMode.js');
    apps[name] = { App: (await import('./App.jsx')).default, serverClock: together.serverClock };
  }
}

// React applies updates when an act() ends, so time moves in small steps, as it does for a real device.
export async function tick(ms) {
  const step = ms > 5000 ? 100 : 25;
  for (let left = ms; left >= 0; left -= step) {
    await act(async () => { await vi.advanceTimersByTimeAsync(Math.min(step, left)); });
    if (left === 0) break;
  }
}

export function startWorld({ room, clockAheadMs = 0 } = {}) {
  vi.useFakeTimers({ now: new Date('2026-12-22T10:00:00Z') });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.stubGlobal('fetch', vi.fn(async url => ({ ok: true, json: async () => ({ items: String(url).includes('q=') ? SONGS.map(t => ({ id: { videoId: t.id }, snippet: { title: t.title, channelTitle: t.artist, thumbnails: {} } })) : [] }) })));
  world = { devices: {}, server: null };
  world.server = createServer(room, clockAheadMs);
  return world;
}

// Opens the app on one device. Opening it again after close() is a page refresh or a rejoin.
export async function join(name, options = {}) {
  const old = world.devices[name];
  const device = createDevice(name, options.userId === undefined ? (name === 'A' ? OWNER : PARTNER) : options.userId, options.net || (old && { ...old.net, live: false }));
  device.mode = options.mode;
  world.devices[name] = device;
  apps[name].serverClock?.reset();
  window.YT = { PlayerState: { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 }, Player: function Player(_, opts) {
    const player = new FakePlayer(opts.events, opts.videoId, device.net);
    device.player = player;
    setTimeout(() => opts.events.onReady({ target: player }), device.net.playerReadyMs);
    return player;
  } };
  const { App } = apps[name];
  const view = render(<App />);
  const q = selector => view.container.querySelector(selector);
  const button = label => q(`.player-bar [aria-label="${label}"]`);
  Object.assign(device, {
    container: view.container,
    text: () => view.container.textContent,
    status: () => q('.room-status')?.textContent,
    song: () => device.player.id,
    position: () => device.player.position(),
    playing: () => device.player.state === 1,
    seeks: () => device.player.log.filter(([kind]) => kind === 'seek').length,
    loads: () => device.player.log.filter(([kind]) => kind === 'load').length,
    showsPause: () => Boolean(button('Pause')),
    toggle: () => fireEvent.click(button('Pause') || button('Play')),
    next: () => fireEvent.click(button('Next')),
    slider: () => q('.player-bar .seek-slider'),
    seek(seconds) { fireEvent.pointerDown(device.slider()); fireEvent.change(device.slider(), { target: { value: String(seconds) } }); fireEvent.pointerUp(device.slider()); },
    async search() {
      const input = q('.search-box input');
      fireEvent.change(input, { target: { value: 'mix' } }); fireEvent.submit(input.closest('form'));
      await tick(50);
    },
    row: title => [...view.container.querySelectorAll('.track-row')].find(r => r.querySelector('.track-name strong')?.textContent === title),
    pick: song => fireEvent.click(device.row(song.title).querySelector('.track-name')),
    enqueue: song => fireEvent.click(device.row(song.title).querySelector('[aria-label="Add to queue"]')),
    openQueue() { if (!q('.queue-panel')) fireEvent.click(button('Queue')); return q('.queue-panel'); },
    // The queue as shown: title, and who added it.
    queue: () => [...device.openQueue().querySelectorAll('.queue-entry')].map(e => { const [, by] = [...e.querySelectorAll('small')].map(x => x.textContent); return [e.querySelector('.queue-item span').childNodes[e.querySelector('em') ? 1 : 0].textContent, by === 'Added by you' ? 'me' : by ? 'partner' : undefined]; }),
    songs: () => device.queue().map(([title]) => title),
    unqueue: song => device.openQueue().querySelector(`[aria-label="Remove ${song.title} from queue"]`),
    toast: () => q('.toast')?.textContent || '',
    title: () => q('.player-bar .player-track strong')?.textContent,
    settings: () => q('.pw-settings-panel') || fireEvent.click([...view.container.querySelectorAll('button')].find(b => b.textContent.trim() === 'Settings')),
    mode_: async label => { fireEvent.click([...view.container.querySelectorAll('.pw-mode-buttons button')].find(b => b.textContent.includes(label))); },
    home: () => { fireEvent.click([...view.container.querySelectorAll('.sidebar button')].find(b => b.textContent === 'Home')); return q('.home-view'); },
    close() { view.unmount(); device.net.live = false; },
  });
  await tick(0);
  return device;
}

export const gap = () => Math.abs(world.devices.A.position() - world.devices.B.position());

// Both devices in the room, listening to Song 1 which the owner started.
export async function bothListening({ netA, netB, ...options } = {}) {
  startWorld(options);
  const A = await join('A', { net: netA });
  await tick(500);
  await A.search();
  A.pick(S1);
  await tick(1500);
  const B = await join('B', { net: netB });
  await tick(3000);
  await B.search();
  return { A, B, server: world.server };
}
