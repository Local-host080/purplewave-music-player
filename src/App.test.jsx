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
});
