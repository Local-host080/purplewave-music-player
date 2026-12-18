import React from 'react';
import { render, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./supabaseClient', () => {
  const session = { user: { id: 'test-user' } };
  const query = { select: () => query, eq: () => query, order: () => query, insert: () => query, upsert: () => query,
    maybeSingle: async () => ({ data: null }), then: resolve => resolve({ data: [], error: null }) };
  // Shared provider switches, all on.
  const providerSettings = { select: async () => ({ data: ['jiosaavn', 'gaana', 'youtube'].map(provider_id => ({ provider_id, enabled: true })), error: null }) };
  return { supabase: {
    auth: { getSession: async () => ({ data: { session } }), onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
    from: table => (table === 'pw_provider_settings' ? providerSettings : query),
  } };
});
const { default: App } = await import('./App.jsx');

afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); delete window.YT; });

describe('now playing', () => {
  it('stays open on Next, and Previous returns to the song it came from', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: true }));
    window.YT = { PlayerState: {}, Player: function Player() { return { setVolume() {}, destroy() {} }; } };
    const { container } = render(<App />);
    await waitFor(() => expect(container.querySelector('.player-track')).not.toBeNull());
    await act(async () => { await new Promise(r => setTimeout(r, 0)); }); // provider switches load
    // Start from a list (the starter picks) so Next has songs to choose from without a search.
    fireEvent.click(container.querySelector('.hero-copy .primary-button'));
    fireEvent.click(container.querySelector('.player-track'));
    const title = () => container.querySelector('.player-bar .player-track strong').textContent;
    const first = title();
    fireEvent.click(container.querySelector('.expanded-controls [aria-label="Next"]'));
    expect(title()).not.toBe(first);
    fireEvent.click(container.querySelector('.expanded-controls [aria-label="Previous"]'));
    expect(title()).toBe(first);
    expect(container.querySelector('.mobile-player-overlay')).not.toBeNull();
  });
});
