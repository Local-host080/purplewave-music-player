import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';

vi.mock('./supabaseClient', () => {
  const result = { data: null, error: null };
  const query = { select: () => query, eq: () => query, order: () => query, maybeSingle: async () => result, insert: async () => result, then: resolve => resolve(result) };
  const channel = { on: () => channel, subscribe: () => channel };
  return { supabase: {
    auth: {
      getSession: async () => ({ data: { session: { user: { id: '0f86bdcd-85bd-4f55-b91f-443ed3a5ef7b' } } } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
    from: () => query,
    rpc: vi.fn(async () => result),
    channel: () => channel,
    removeChannel() {},
  } };
});

import App from './App.jsx';
import { supabase } from './supabaseClient';

afterEach(() => { cleanup(); localStorage.clear(); delete window.YT; vi.unstubAllGlobals(); });

describe('play button', () => {
  it('shows Play when autoplay is blocked, and resumes without publishing to the room', async () => {
    let events;
    const player = { setVolume() {}, cueVideoById() {}, loadVideoById: vi.fn(), playVideo: vi.fn(), pauseVideo() {}, destroy() {} };
    window.YT = {
      PlayerState: { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, CUED: 5 },
      Player: function Player(_id, options) { events = options.events; return player; },
    };
    vi.stubGlobal('fetch', async () => ({ ok: true }));
    localStorage.setItem('purplewave-session-recovery-v1', JSON.stringify({ playing: true }));

    const { container } = render(<App />);
    await waitFor(() => expect(events).toBeDefined());
    act(() => events.onReady({ target: player }));
    act(() => events.onStateChange({ data: -1 }));

    const button = () => container.querySelector('.player-bar .play-button');
    expect(button().querySelector('.lucide-play')).not.toBeNull();

    player.playVideo.mockClear();
    fireEvent.click(button());
    expect(player.playVideo).toHaveBeenCalled();
    expect(supabase.rpc).not.toHaveBeenCalled();

    act(() => events.onStateChange({ data: 1 }));
    expect(button().querySelector('.lucide-pause')).not.toBeNull();
  });

  it('follows the dock when it changes song or pauses without sending events', async () => {
    let events;
    let state = -1;
    let video = { video_id: 'JGwWNGJdvx8' };
    const player = { setVolume() {}, cueVideoById() {}, loadVideoById: vi.fn(), playVideo() {}, pauseVideo() {}, destroy() {},
      getPlayerState: () => state, getVideoData: () => video };
    window.YT = {
      PlayerState: { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 },
      Player: function Player(_id, options) { events = options.events; return player; },
    };
    vi.stubGlobal('fetch', async () => ({ ok: true }));

    const { container } = render(<App />);
    await waitFor(() => expect(events).toBeDefined());
    act(() => events.onReady({ target: player }));
    const title = () => container.querySelector('.player-track strong').textContent;
    const icon = name => container.querySelector(`.player-bar .play-button .lucide-${name}`);

    state = 1;
    video = { video_id: 'abc123', title: 'Perfect', author: 'Ed Sheeran' };
    await waitFor(() => expect(title()).toBe('Perfect'), { timeout: 2000 });
    expect(icon('pause')).not.toBeNull();
    expect(player.loadVideoById).not.toHaveBeenCalled();

    state = 2;
    await waitFor(() => expect(icon('play')).not.toBeNull(), { timeout: 2000 });
  });

  it('keeps the full-screen player open on next and previous', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: true }));
    window.YT = { PlayerState: {}, Player: function Player() { return { setVolume() {}, destroy() {} }; } };

    const { container } = render(<App />);
    await waitFor(() => expect(container.querySelector('.player-track')).not.toBeNull());
    fireEvent.click(container.querySelector('.player-track'));
    for (const name of ['skip-forward', 'skip-back']) {
      fireEvent.click(container.querySelector(`.expanded-controls .lucide-${name}`).closest('button'));
      expect(container.querySelector('.mobile-player-overlay')).not.toBeNull();
    }
  });

  it('does not treat the brief pause while the next song loads as a real pause', async () => {
    let events;
    let video = { video_id: 'JGwWNGJdvx8' };
    const player = { setVolume() {}, cueVideoById() {}, loadVideoById: vi.fn(), playVideo() {}, pauseVideo: vi.fn(), destroy() {},
      getVideoData: () => video };
    window.YT = {
      PlayerState: { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 },
      Player: function Player(_id, options) { events = options.events; return player; },
    };
    vi.stubGlobal('fetch', async () => ({ ok: true }));

    const { container } = render(<App />);
    await waitFor(() => expect(events).toBeDefined());
    act(() => events.onReady({ target: player }));
    act(() => events.onStateChange({ data: 1, target: player }));
    fireEvent.click(container.querySelector('.player-bar .lucide-skip-forward').closest('button'));
    video = { video_id: player.loadVideoById.mock.lastCall[0].videoId };
    player.pauseVideo.mockClear();
    act(() => events.onStateChange({ data: 2, target: player }));
    expect(player.pauseVideo).not.toHaveBeenCalled();
  });
});
