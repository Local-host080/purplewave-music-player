import React from 'react';
import { render, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QUOTES, PARTNER_NICKNAMES } from './greeting.js';

// The Home greeting: the account's own name, a stable quote, and the Together greeting shown only while
// Realtime Presence on the room's private channel reports the partner.
const TEST_URL = 'https://txoezowtmrhrltnkzpsw.supabase.co';
const OWNER = '221500ab-9ba4-494b-8de0-77fbdd19d1c0'; // purplewave-private
const PARTNER = 'c90f60e2-fd86-4f6c-93cc-d2d7ec31f8c1'; // purplewave-private
const TESTER = 'd7556f6b-5b54-4fb0-a1fa-358c7d611e3f'; // purplewave-testers
const TESTER_PARTNER = '98f1aa6d-ff4e-40c0-871d-a602233029df'; // purplewave-testers
const OUTSIDER = '3b1d6f0e-7a2c-4c55-9a51-2f0f4b7d9e10'; // no room

const env = vi.hoisted(() => ({ session: null, listeners: [], prefs: {}, room: null, channels: [], updates: [] }));

vi.mock('./supabaseClient', () => {
  const uid = () => env.session?.user?.id || null;
  const from = (table) => {
    if (table === 'pw_provider_settings') return { select: async () => ({ data: [{ provider_id: 'youtube', enabled: true }], error: null }) };
    const result = () => {
      if (table === 'pw_user_preferences') return { data: env.prefs[uid()] ? [env.prefs[uid()]] : [], error: null };
      if (table === 'pw_room') return { data: env.room ? [env.room] : [], error: null };
      return { data: [], error: null };
    };
    const q = new Proxy({}, { get: (_, key) => {
      if (key === 'then') return (res, rej) => Promise.resolve(result()).then(res, rej);
      if (key === 'maybeSingle' || key === 'single') return async () => ({ data: result().data[0] || null, error: null });
      return () => q;
    } });
    return q;
  };
  // Records every channel; a presence channel's handlers, subscribe callback and tracked payloads.
  const channel = (name, opts) => {
    const ch = { name, opts, handlers: {}, tracked: [], state: {}, removed: false, statusCb: null,
      on(type, filter, handler) { if (type === 'presence') ch.handlers[filter.event] = handler; return ch; },
      subscribe(cb) { ch.statusCb = cb; return ch; },
      track: async payload => { ch.tracked.push(payload); },
      untrack: async () => { ch.tracked.push('untracked'); },
      presenceState: () => ch.state,
    };
    env.channels.push(ch);
    return ch;
  };
  const emit = event => env.listeners.forEach(cb => cb(event, env.session));
  return { supabase: {
    auth: {
      getSession: async () => ({ data: { session: env.session } }),
      onAuthStateChange: cb => { env.listeners.push(cb); return { data: { subscription: { unsubscribe() { env.listeners = env.listeners.filter(l => l !== cb); } } } }; },
      signOut: async () => { env.session = null; emit('SIGNED_OUT'); return {}; },
      updateUser: async ({ data }) => {
        env.updates.push(data);
        env.session = { ...env.session, user: { ...env.session.user, user_metadata: { ...env.session.user.user_metadata, ...data } } };
        emit('USER_UPDATED');
        return { data: { user: env.session.user }, error: null };
      },
    },
    from, channel, removeChannel: ch => { ch.removed = true; },
    rpc: async () => ({ data: null, error: null }),
  } };
});

vi.stubEnv('VITE_SUPABASE_URL', TEST_URL);
const { default: App } = await import('./App.jsx');

afterEach(() => {
  cleanup(); vi.unstubAllGlobals(); delete window.YT; localStorage.clear();
  Object.assign(env, { session: null, listeners: [], prefs: {}, room: null, channels: [], updates: [] });
});

const settle = () => act(async () => { await new Promise(r => setTimeout(r, 20)); });
const user = (id, displayName, email = 'someone@example.com') => ({ id, email, user_metadata: displayName === undefined ? { email_verified: true } : { email_verified: true, display_name: displayName } });

async function open(sessionUser) {
  env.session = sessionUser ? { user: sessionUser } : null;
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ items: [] }) })));
  window.YT = { PlayerState: { ENDED: 0, PLAYING: 1, PAUSED: 2 }, Player: function Player() { return { loadVideoById() {}, cueVideoById() {}, getVideoData: () => ({}), getCurrentTime: () => 0, getDuration: () => 0, getPlayerState: () => -1, playVideo() {}, pauseVideo() {}, seekTo() {}, setVolume() {}, destroy() {} }; } };
  const view = render(<App />);
  await settle();
  const c = view.container;
  return {
    c,
    heading: () => c.querySelector('.home-greeting h1')?.textContent,
    quote: () => c.querySelector('.home-quote blockquote p')?.textContent,
    button: text => [...c.querySelectorAll('button')].find(b => b.textContent.trim() === text),
    presence: () => env.channels.filter(ch => ch.name.startsWith('pw-presence:') && !ch.removed).at(-1),
  };
}
// Presence as Supabase would report it, followed by the sync event.
async function presence(ch, state) { ch.state = state; await act(async () => { ch.handlers.sync?.(); }); }
async function switchAccount(sessionUser) {
  await act(async () => { env.session = sessionUser ? { user: sessionUser } : null; env.listeners.forEach(cb => cb(sessionUser ? 'SIGNED_IN' : 'SIGNED_OUT', env.session)); });
  await settle();
}

describe('the personal greeting', () => {
  it('shows the signed-in account\'s own display name', async () => {
    const app = await open(user(OUTSIDER, 'Asha'));
    expect(app.heading()).toMatch(/^Good (morning|afternoon|evening), Asha$/);
  });

  it('falls back to "there" without a display name', async () => {
    const app = await open(user(OUTSIDER, undefined));
    expect(app.heading()).toMatch(/, there$/);
  });

  it('never shows the email address or its name part as the name', async () => {
    const app = await open(user(OUTSIDER, 'asha.r@example.com', 'asha.r@example.com'));
    expect(app.heading()).toMatch(/, there$/);
    expect(app.c.querySelector('.home-greeting').textContent).not.toMatch(/asha\.r/);
  });

  it('changes straight away when another account signs in', async () => {
    const app = await open(user(OUTSIDER, 'Asha'));
    expect(app.heading()).toMatch(/, Asha$/);
    await switchAccount(user(TESTER, 'Ravi'));
    expect(app.heading()).toMatch(/, Ravi$/);
    await switchAccount(user(TESTER_PARTNER, undefined));
    expect(app.heading()).toMatch(/, there$/);
  });

  it('saves a name from Settings to the account\'s own metadata, and refuses an email', async () => {
    const app = await open(user(OUTSIDER, undefined));
    fireEvent.click(app.button('Settings'));
    const input = app.c.querySelector('#pw-display-name');
    fireEvent.change(input, { target: { value: 'me@example.com' } });
    await act(async () => { fireEvent.submit(input.closest('form')); });
    expect(env.updates).toEqual([]);
    fireEvent.change(input, { target: { value: '  Asha  ' } });
    await act(async () => { fireEvent.submit(input.closest('form')); });
    expect(env.updates).toEqual([{ display_name: 'Asha' }]);
    fireEvent.click(app.button('Home'));
    expect(app.heading()).toMatch(/, Asha$/);
  });
});

describe('the sidebar account card', () => {
  it('shows the saved name, never the email, and follows a name change', async () => {
    const card = c => c.querySelector('.account-card strong').textContent;
    const app = await open(user(OUTSIDER, undefined, 'asha.r@example.com'));
    expect(card(app.c)).toBe('Signed in');
    expect(app.c.querySelector('.account-card').textContent).not.toMatch(/asha\.r/);
    fireEvent.click(app.button('Settings'));
    const input = app.c.querySelector('#pw-display-name');
    fireEvent.change(input, { target: { value: 'Asha' } });
    await act(async () => { fireEvent.submit(input.closest('form')); });
    expect(card(app.c)).toBe('Asha');
    expect(app.c.querySelector('.account-card .avatar').textContent).toBe('A');
    await switchAccount(user(TESTER, 'Ravi'));
    expect(card(app.c)).toBe('Ravi');
  });
});

describe('the quote', () => {
  it('is one of the quotes and stays the same through ordinary re-renders', async () => {
    const app = await open(user(OUTSIDER, 'Asha'));
    const first = app.quote();
    expect(QUOTES.map(q => q.text)).toContain(first);
    fireEvent.click(app.button('Settings'));
    fireEvent.click(app.button('Settings'));
    fireEvent.click(app.button('Explore'));
    fireEvent.click(app.button('Home'));
    await act(async () => { await new Promise(r => setTimeout(r, 1100)); }); // two ticks of the player clock
    expect(app.quote()).toBe(first);
  });

  it('is fresh on a new sign-in and on a new page load', async () => {
    let app = await open(user(OUTSIDER, 'Asha'));
    const first = app.quote();
    await switchAccount(null);
    await switchAccount(user(OUTSIDER, 'Asha'));
    const second = app.quote();
    expect(second).not.toBe(first);
    cleanup();
    app = await open(user(OUTSIDER, 'Asha'));
    expect(app.quote()).not.toBe(second);
  });
});

describe('the Together greeting', () => {
  const room = { id: 'purplewave-private', current_video_id: 'JGwWNGJdvx8', is_playing: true, playback_position: 3, command_seq: 4, command_by: PARTNER, updated_at: new Date().toISOString() };

  it('appears only once Presence on the private room channel reports the partner', async () => {
    env.room = room; // a live room row and Together Mode alone are not a connected partner
    const app = await open(user(OWNER, 'Asha'));
    await waitFor(() => expect(app.c.textContent).toContain('Together room connected'));
    const ch = app.presence();
    expect(ch.name).toBe('pw-presence:purplewave-private');
    expect(ch.opts.config).toMatchObject({ private: true, presence: { key: OWNER } });
    expect(app.heading()).toMatch(/, Asha$/);
    await act(async () => { ch.statusCb('SUBSCRIBED'); });
    expect(ch.tracked).toEqual([{ name: 'Asha' }]);
    expect(app.heading()).toMatch(/, Asha$/);
    await presence(ch, { [OWNER]: [{ name: 'Asha' }], [PARTNER]: [{ name: 'Ignored in this room' }] });
    expect(app.heading()).toMatch(/^Good (morning|afternoon|evening), Asha & (Cuttu|Meghudii)$/);
    expect(app.c.querySelector('.home-greeting p').textContent).toBe('Listening together right now.');
  });

  it('keeps the same nickname through re-renders and the partner leaving and coming back', async () => {
    env.room = room;
    const app = await open(user(OWNER, 'Asha'));
    const ch = app.presence();
    await act(async () => { ch.statusCb('SUBSCRIBED'); });
    await presence(ch, { [PARTNER]: [{}] });
    const nickname = app.heading().split(' & ')[1];
    expect(PARTNER_NICKNAMES).toContain(nickname);
    fireEvent.click(app.button('Explore'));
    fireEvent.click(app.button('Home'));
    await presence(ch, {});
    await presence(ch, { [PARTNER]: [{}] });
    expect(app.heading().split(' & ')[1]).toBe(nickname);
  });

  it('goes back to the personal greeting when the partner leaves or the channel drops', async () => {
    env.room = room;
    const app = await open(user(OWNER, 'Asha'));
    const ch = app.presence();
    await act(async () => { ch.statusCb('SUBSCRIBED'); });
    await presence(ch, { [PARTNER]: [{}] });
    expect(app.heading()).toContain(' & ');
    ch.state = {}; await act(async () => { ch.handlers.leave(); });
    expect(app.heading()).toMatch(/, Asha$/);
    await presence(ch, { [PARTNER]: [{}] });
    expect(app.heading()).toContain(' & ');
    await act(async () => { ch.statusCb('CHANNEL_ERROR'); });
    expect(app.heading()).toMatch(/, Asha$/);
  });

  it('ignores this account on another device and anyone who is not the room partner', async () => {
    env.room = room;
    const app = await open(user(OWNER, 'Asha'));
    const ch = app.presence();
    await act(async () => { ch.statusCb('SUBSCRIBED'); });
    await presence(ch, { [OWNER]: [{}, {}], [TESTER]: [{ name: 'Not in this room' }], [OUTSIDER]: [{}] });
    expect(app.heading()).toMatch(/, Asha$/);
  });

  it('uses the partner\'s own name in the testers\' room, never the nicknames', async () => {
    env.room = { ...room, id: 'purplewave-testers' };
    const app = await open(user(TESTER, 'Ravi'));
    const ch = app.presence();
    expect(ch.name).toBe('pw-presence:purplewave-testers');
    await act(async () => { ch.statusCb('SUBSCRIBED'); });
    await presence(ch, { [TESTER_PARTNER]: [{ name: 'Kiran' }] });
    expect(app.heading()).toMatch(/, Ravi & Kiran$/);
    await presence(ch, { [TESTER_PARTNER]: [{ name: 'kiran@example.com' }] });
    expect(app.heading()).toMatch(/, Ravi & your partner$/);
  });

  it('treats a timed-out or closed channel and a partner with no presence left as disconnected', async () => {
    env.room = room;
    const app = await open(user(OWNER, 'Asha'));
    const ch = app.presence();
    for (const status of ['TIMED_OUT', 'CLOSED']) {
      await act(async () => { ch.statusCb('SUBSCRIBED'); });
      await presence(ch, { [PARTNER]: [{}] });
      expect(app.heading()).toContain(' & ');
      await act(async () => { ch.statusCb(status); });
      expect(app.heading()).toMatch(/, Asha$/);
    }
    // A stale key with no metas left (the partner's last tab went away) is not a connected partner.
    await act(async () => { ch.statusCb('SUBSCRIBED'); });
    await presence(ch, { [PARTNER]: [] });
    expect(app.heading()).toMatch(/, Asha$/);
  });

  it('ignores late events from a channel it has already left', async () => {
    env.room = room;
    const app = await open(user(OWNER, 'Asha'));
    const old = app.presence();
    await act(async () => { old.statusCb('SUBSCRIBED'); });
    await switchAccount(user(OUTSIDER, 'Dev'));
    expect(old.removed).toBe(true);
    old.state = { [PARTNER]: [{}] };
    await act(async () => { old.handlers.sync(); old.statusCb('SUBSCRIBED'); });
    expect(app.heading()).toMatch(/, Dev$/);
    expect(old.tracked).toEqual([{ name: 'Asha' }]);
  });

  it('sends the current name after a reconnect, not the one from when the channel opened', async () => {
    env.room = { ...room, id: 'purplewave-testers' };
    const app = await open(user(TESTER, 'Ravi'));
    const ch = app.presence();
    await act(async () => { ch.statusCb('SUBSCRIBED'); });
    fireEvent.click(app.button('Settings'));
    const input = app.c.querySelector('#pw-display-name');
    fireEvent.change(input, { target: { value: 'Ravi K' } });
    await act(async () => { fireEvent.submit(input.closest('form')); });
    expect(ch.tracked.at(-1)).toEqual({ name: 'Ravi K' });
    await act(async () => { ch.statusCb('CHANNEL_ERROR'); });
    await act(async () => { ch.statusCb('SUBSCRIBED'); });
    expect(ch.tracked.at(-1)).toEqual({ name: 'Ravi K' });
    expect(app.presence()).toBe(ch); // a name change keeps the same channel
  });

  it('is cleared when the account changes, before anything is reported for the new one', async () => {
    env.room = room;
    const app = await open(user(OWNER, 'Asha'));
    const ch = app.presence();
    await act(async () => { ch.statusCb('SUBSCRIBED'); });
    await presence(ch, { [PARTNER]: [{}] });
    await switchAccount(user(OUTSIDER, 'Dev'));
    expect(ch.removed).toBe(true);
    expect(app.heading()).toMatch(/, Dev$/);
  });
});

describe('Personal Mode', () => {
  it('stays invisible to the partner and shows the personal greeting, even while the partner is in Together Mode', async () => {
    env.prefs[OWNER] = { playback_mode: 'personal', share_activity: true };
    env.room = { id: 'purplewave-private', current_video_id: 'JGwWNGJdvx8', is_playing: true, command_seq: 1, updated_at: new Date().toISOString() };
    const app = await open(user(OWNER, 'Asha'));
    await waitFor(() => expect(app.c.textContent).toContain('Personal playback'));
    // The channel is joined only to see what the partner shares.
    const ch = app.presence();
    await act(async () => { ch.statusCb('SUBSCRIBED'); });
    await presence(ch, { [PARTNER]: [{ name: 'Partner' }] });
    expect(ch.tracked).toEqual([]);
    expect(app.heading()).toMatch(/, Asha$/);
    expect(app.quote()).toBeTruthy();
  });

  it('withdraws from the presence channel when switching from Together to Personal', async () => {
    env.room = { id: 'purplewave-private', current_video_id: 'JGwWNGJdvx8', is_playing: false, command_seq: 1, updated_at: new Date().toISOString() };
    const app = await open(user(OWNER, 'Asha'));
    const ch = app.presence();
    await act(async () => { ch.statusCb('SUBSCRIBED'); });
    await presence(ch, { [PARTNER]: [{}] });
    expect(app.heading()).toContain(' & ');
    fireEvent.click(app.button('Settings'));
    await act(async () => { fireEvent.click(app.button('Personal')); });
    await settle();
    expect(ch.tracked.at(-1)).toBe('untracked');
    expect(app.heading()).toMatch(/, Asha$/);
  });

  it('a non-member never joins a presence channel', async () => {
    const app = await open(user(OUTSIDER, 'Dev'));
    expect(app.presence()).toBeUndefined();
    expect(env.channels.some(ch => ch.name.startsWith('pw-presence:'))).toBe(false);
  });
});
