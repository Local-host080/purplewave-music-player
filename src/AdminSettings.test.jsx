import React from 'react';
import { render, fireEvent, waitFor, cleanup, act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AdminSettings from './AdminSettings.jsx';

afterEach(() => { cleanup(); });

function memoryStorage() {
  const data = new Map();
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
}

const rows = enabled => Object.entries(enabled).map(([provider_id, on]) => ({ provider_id, enabled: on }));

// Stands in for Supabase: pw_is_admin, the settings table and pw_set_provider_enabled.
function fakeClient({ admin = true, adminError = null, enabled = { jiosaavn: true, gaana: true, youtube: true }, loadError = null, setError = null } = {}) {
  const state = { ...enabled };
  const rpc = vi.fn(async (name, args) => {
    if (name === 'pw_is_admin') return adminError ? { data: null, error: adminError } : { data: admin, error: null };
    if (name === 'pw_set_provider_enabled') {
      if (setError) return { data: null, error: setError };
      state[args.p_provider] = args.p_enabled;
      return { data: { provider_id: args.p_provider, enabled: args.p_enabled }, error: null };
    }
    throw new Error(`unexpected rpc ${name}`);
  });
  const select = vi.fn(async () => (loadError ? { data: null, error: loadError } : { data: rows(state), error: null }));
  return { rpc, from: vi.fn(() => ({ select })), select, state };
}

const setCalls = client => client.rpc.mock.calls.filter(([name]) => name === 'pw_set_provider_enabled');

async function open(options = {}, props = {}) {
  const client = fakeClient(options);
  const view = render(<AdminSettings client={client} youtubeConfigured storage={memoryStorage()} {...props} />);
  await waitFor(() => expect(client.rpc).toHaveBeenCalledWith('pw_is_admin'));
  return { client, view, toggle: name => view.getByRole('switch', { name: `${name} for everyone` }) };
}

async function shown(view) {
  await waitFor(() => expect(view.getByRole('region', { name: 'Admin Settings' })).toBeTruthy());
}

describe('Admin Settings', () => {
  it('is hidden from a normal user, who never reads or changes settings', async () => {
    const { client, view } = await open({ admin: false });
    await act(async () => {});
    expect(view.queryByRole('region', { name: 'Admin Settings' })).toBeNull();
    expect(view.queryAllByRole('switch')).toHaveLength(0);
    expect(client.from).not.toHaveBeenCalled();
    expect(setCalls(client)).toHaveLength(0);
  });

  it('stays hidden when the Admin check fails or returns anything but true', async () => {
    for (const options of [{ adminError: { code: '42501' } }, { admin: 'true' }, { admin: null }]) {
      const { view } = await open(options);
      await act(async () => {});
      expect(view.queryByRole('region', { name: 'Admin Settings' })).toBeNull();
      cleanup();
    }
  });

  it('shows the three switches in priority order with their status', async () => {
    const { view } = await open({ enabled: { jiosaavn: true, gaana: false, youtube: true } });
    await shown(view);
    const switches = view.getAllByRole('switch');
    expect(switches.map(s => s.getAttribute('aria-label'))).toEqual(['JioSaavn for everyone', 'Gaana for everyone', 'YouTube for everyone']);
    expect(switches.map(s => s.getAttribute('aria-checked'))).toEqual(['true', 'false', 'true']);
    const text = view.getByRole('region', { name: 'Admin Settings' }).textContent;
    expect(text).toContain('1. JioSaavn · PrimaryUnavailable; authorised integration required · Switch is on but has no effect');
    expect(text).toContain('2. Gaana · First fallbackUnavailable; authorised integration required');
    expect(text).not.toContain('2. Gaana · First fallbackUnavailable; authorised integration required ·');
    expect(text).toContain('3. YouTube · Final fallbackActive and configured');
  });

  it('cannot switch on a provider that has no authorised integration, and shows YouTube as off when it is', async () => {
    const { client, view, toggle } = await open({ enabled: { jiosaavn: false, gaana: false, youtube: false } });
    await shown(view);
    for (const name of ['JioSaavn', 'Gaana']) {
      expect(toggle(name).disabled).toBe(true);
      fireEvent.click(toggle(name));
    }
    expect(toggle('YouTube').disabled).toBe(false);
    expect(view.getByRole('region', { name: 'Admin Settings' }).textContent).toContain('3. YouTube · Final fallbackOff for everyone · Configured');
    expect(setCalls(client)).toHaveLength(0);
  });

  it('changes a switch only through pw_set_provider_enabled and confirms it', async () => {
    const { client, view, toggle } = await open();
    await shown(view);
    fireEvent.click(toggle('Gaana'));
    await waitFor(() => expect(view.getByRole('status').textContent).toBe('Gaana is now off for everyone.'));
    expect(setCalls(client)).toEqual([['pw_set_provider_enabled', { p_provider: 'gaana', p_enabled: false }]]);
    expect(toggle('Gaana').getAttribute('aria-checked')).toBe('false');
    expect(client.from.mock.results.length).toBeGreaterThan(0);
  });

  it('warns before turning off the last configured provider, and Cancel does nothing', async () => {
    const { client, view, toggle } = await open();
    await shown(view);
    fireEvent.click(toggle('YouTube'));
    expect(view.getByRole('alert').textContent).toContain('Playback will be unavailable for everyone');
    expect(setCalls(client)).toHaveLength(0);
    fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
    expect(view.queryByRole('alert')).toBeNull();
    expect(setCalls(client)).toHaveLength(0);
    expect(toggle('YouTube').getAttribute('aria-checked')).toBe('true');
  });

  it('turns off the last configured provider after "Turn off anyway"', async () => {
    const { client, view, toggle } = await open();
    await shown(view);
    fireEvent.click(toggle('YouTube'));
    fireEvent.click(view.getByRole('button', { name: 'Turn off anyway' }));
    await waitFor(() => expect(view.getByRole('status').textContent).toBe('YouTube is now off for everyone.'));
    expect(setCalls(client)).toEqual([['pw_set_provider_enabled', { p_provider: 'youtube', p_enabled: false }]]);
  });

  it('does not warn when a configured provider stays on', async () => {
    const { client, view, toggle } = await open();
    await shown(view);
    fireEvent.click(toggle('JioSaavn')); // not configured, so YouTube still plays
    await waitFor(() => expect(setCalls(client)).toHaveLength(1));
    expect(view.queryByText(/Playback will be unavailable/)).toBeNull();
  });

  it('turning a provider on never warns', async () => {
    const { client, view, toggle } = await open({ enabled: { jiosaavn: false, gaana: false, youtube: false } });
    await shown(view);
    fireEvent.click(toggle('YouTube'));
    await waitFor(() => expect(view.getByRole('status').textContent).toBe('YouTube is now on for everyone.'));
    expect(setCalls(client)).toEqual([['pw_set_provider_enabled', { p_provider: 'youtube', p_enabled: true }]]);
  });

  it('shows the server refusal and leaves the switch as it was', async () => {
    const { view, toggle } = await open({ setError: { code: '42501', message: 'Only an Admin can change provider settings.' } });
    await shown(view);
    fireEvent.click(toggle('Gaana'));
    await waitFor(() => expect(view.getByRole('alert').textContent).toBe('Only an Admin can change provider settings.'));
    expect(toggle('Gaana').getAttribute('aria-checked')).toBe('true');
  });

  it('shows a connection error for other failures', async () => {
    const { view, toggle } = await open({ setError: { code: 'PGRST000', message: 'network' } });
    await shown(view);
    fireEvent.click(toggle('Gaana'));
    await waitFor(() => expect(view.getByRole('alert').textContent).toBe('Could not save the change. Check your connection and try again.'));
  });

  it('locks the switches when the settings cannot be loaded, and can retry', async () => {
    const { client, view } = await open({ loadError: { message: 'down' } });
    await shown(view);
    await waitFor(() => expect(view.getByRole('alert').textContent).toContain('Could not load the current provider settings'));
    expect(view.getAllByRole('switch').every(s => s.disabled)).toBe(true);
    expect(view.getByRole('region', { name: 'Admin Settings' }).textContent).toContain('Status unknown');
    const loads = client.select.mock.calls.length;
    fireEvent.click(view.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(client.select.mock.calls.length).toBe(loads + 1));
    expect(setCalls(client)).toHaveLength(0);
  });
});
