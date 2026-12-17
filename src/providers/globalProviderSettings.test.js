import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createGlobalProviderSettings, parseGlobalSettings, wouldDisableLastWorkingProvider,
  GLOBAL_PROVIDER_SETTINGS_KEY, GLOBAL_PROVIDER_SETTINGS_TABLE,
} from './globalProviderSettings.js';
import { createProviderSettings } from './providerSettings.js';
import { createProviderManager } from './providerManager.js';
import { createTrack } from './trackModel.js';

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return { data, getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
}

const rows = (jiosaavn, gaana, youtube) => [
  { provider_id: 'jiosaavn', enabled: jiosaavn },
  { provider_id: 'gaana', enabled: gaana },
  { provider_id: 'youtube', enabled: youtube },
];

function fakeClient(result) {
  const calls = [];
  return {
    calls,
    from(table) {
      calls.push(table);
      return { select: async columns => { calls.push(columns); return typeof result === 'function' ? result() : result; } };
    },
  };
}

const allOff = { jiosaavn: false, gaana: false, youtube: false };

test('reads switches from the provider settings table', async () => {
  const client = fakeClient({ data: rows(false, true, true), error: null });
  const global = createGlobalProviderSettings({ client, storage: memoryStorage() });
  assert.deepEqual(await global.load(), { ok: true });
  assert.deepEqual(client.calls, [GLOBAL_PROVIDER_SETTINGS_TABLE, 'provider_id, enabled']);
  assert.deepEqual(global.snapshot(), { source: 'server', enabled: { jiosaavn: false, gaana: true, youtube: true } });
});

test('with no cache and before any load, every provider is off', () => {
  const global = createGlobalProviderSettings({ client: fakeClient({ data: [], error: null }), storage: memoryStorage() });
  assert.deepEqual(global.snapshot(), { source: 'none', enabled: allOff });
});

test('a failed load with no cache keeps every provider off', async () => {
  for (const client of [
    fakeClient({ data: null, error: { message: 'network' } }),
    fakeClient(() => { throw new Error('offline'); }),
    fakeClient({ data: { not: 'rows' }, error: null }),
  ]) {
    const global = createGlobalProviderSettings({ client, storage: memoryStorage() });
    assert.deepEqual(await global.load(), { ok: false });
    assert.deepEqual(global.snapshot(), { source: 'none', enabled: allOff });
  }
});

test('a failed load falls back to the last known settings and survives a refresh', async () => {
  const storage = memoryStorage();
  await createGlobalProviderSettings({ client: fakeClient({ data: rows(false, false, true), error: null }), storage }).load();

  // A new instance stands in for a page refresh.
  const afterRefresh = createGlobalProviderSettings({ client: fakeClient({ data: null, error: { message: 'down' } }), storage });
  assert.deepEqual(afterRefresh.snapshot(), { source: 'cache', enabled: { jiosaavn: false, gaana: false, youtube: true } });
  assert.deepEqual(await afterRefresh.load(), { ok: false });
  assert.deepEqual(afterRefresh.snapshot(), { source: 'cache', enabled: { jiosaavn: false, gaana: false, youtube: true } });
});

test('a later failure keeps the settings from the last successful load', async () => {
  let response = { data: rows(true, false, true), error: null };
  const global = createGlobalProviderSettings({ client: fakeClient(() => response), storage: memoryStorage() });
  await global.load();
  response = { data: null, error: { message: 'down' } };
  await global.load();
  assert.deepEqual(global.snapshot(), { source: 'cache', enabled: { jiosaavn: true, gaana: false, youtube: true } });
});

test('missing, unknown or malformed rows count as off', () => {
  assert.deepEqual(parseGlobalSettings([
    { provider_id: 'youtube', enabled: 'true' },
    { provider_id: 'spotify', enabled: true },
    null,
    { provider_id: 'gaana', enabled: true },
  ]), { jiosaavn: false, gaana: true, youtube: false });
  assert.equal(parseGlobalSettings(null), null);
});

test('a corrupt cache is ignored and fails safe', () => {
  for (const cached of ['not json', '"text"', '{"youtube":"yes"}']) {
    const global = createGlobalProviderSettings({ client: fakeClient({}), storage: memoryStorage({ [GLOBAL_PROVIDER_SETTINGS_KEY]: cached }) });
    assert.equal(global.isEnabled('youtube'), false, cached);
  }
});

test('storage that refuses writes still uses the loaded settings', async () => {
  const storage = { getItem: () => null, setItem: () => { throw new Error('full'); } };
  const global = createGlobalProviderSettings({ client: fakeClient({ data: rows(false, false, true), error: null }), storage });
  assert.deepEqual(await global.load(), { ok: true });
  assert.equal(global.isEnabled('youtube'), true);
});

test('a global switch overrides the device switch without changing it', async () => {
  const storage = memoryStorage();
  const global = createGlobalProviderSettings({ client: fakeClient({ data: rows(false, true, false), error: null }), storage: memoryStorage() });
  await global.load();
  const settings = createProviderSettings({ storage, global });
  assert.equal(settings.externalEnabled(), true);
  assert.deepEqual(['jiosaavn', 'gaana', 'youtube'].map(settings.isEnabled), [false, true, false]);

  settings.setExternalEnabled(false); // device off still applies on top
  assert.deepEqual(['jiosaavn', 'gaana', 'youtube'].map(settings.isEnabled), [false, false, false]);
  assert.equal(storage.data.get('pw-external-providers'), 'off');
});

test('without global settings the device switch behaves as before', () => {
  const settings = createProviderSettings({ storage: memoryStorage() });
  settings.setExternalEnabled(false);
  assert.deepEqual(['jiosaavn', 'gaana', 'youtube'].map(settings.isEnabled), [false, false, true]);
});

// Fallback through the manager, driven only by global switches.
async function playWith(globalRows) {
  const log = [];
  const global = createGlobalProviderSettings({ client: fakeClient({ data: globalRows, error: null }), storage: memoryStorage() });
  if (globalRows) await global.load();
  const settings = createProviderSettings({ storage: memoryStorage(), global });
  const track = createTrack({ provider: 'jiosaavn', providerTrackId: 'j-1', title: 'Tum Hi Ho', artist: 'Arijit Singh', durationSec: 262, playbackType: 'audio-stream' });
  const providers = ['jiosaavn', 'gaana', 'youtube'].map(id => ({
    id,
    isConfigured: () => true,
    search: async () => { log.push(`${id}:search`); return [{ ...track, provider: id, providerTrackId: `${id}-1`, available: true }]; },
    resolvePlayback: async () => { log.push(`${id}:resolve`); return { id }; },
  }));
  const manager = createProviderManager({ providers, settings });
  try {
    return { log, result: await manager.play(track, { startPlayback: async () => {} }), active: manager.activeProviderIds() };
  } catch (error) {
    return { log, error, active: manager.activeProviderIds() };
  }
}

test('fallback skips globally disabled providers in priority order', async () => {
  const cases = [
    [rows(true, true, true), 'jiosaavn', ['jiosaavn', 'gaana', 'youtube']],
    [rows(false, true, true), 'gaana', ['gaana', 'youtube']],
    [rows(false, false, true), 'youtube', ['youtube']],
    [rows(true, false, true), 'jiosaavn', ['jiosaavn', 'youtube']],
    [rows(false, true, false), 'gaana', ['gaana']],
  ];
  for (const [globalRows, expected, active] of cases) {
    const { result, log, active: actual } = await playWith(globalRows);
    assert.equal(result.provider, expected);
    assert.deepEqual(actual, active);
    assert.ok(log.every(entry => active.includes(entry.split(':')[0])), `disabled provider was called: ${log}`);
  }
});

test('with every provider off, or no settings at all, nothing is called and play fails cleanly', async () => {
  for (const globalRows of [rows(false, false, false), null]) {
    const { error, log, active } = await playWith(globalRows);
    assert.equal(error.code, 'all_failed');
    assert.deepEqual(error.failures, []);
    assert.deepEqual(log, []);
    assert.deepEqual(active, []);
  }
});

test('warns only when switching off the last provider that is both enabled and configured', () => {
  const configured = { jiosaavn: false, gaana: false, youtube: true };
  assert.equal(wouldDisableLastWorkingProvider({ enabled: { jiosaavn: true, gaana: true, youtube: true }, configured }, 'youtube'), true);
  assert.equal(wouldDisableLastWorkingProvider({ enabled: { jiosaavn: true, gaana: true, youtube: true }, configured }, 'jiosaavn'), false);
  const allConfigured = { jiosaavn: true, gaana: true, youtube: true };
  assert.equal(wouldDisableLastWorkingProvider({ enabled: { jiosaavn: false, gaana: true, youtube: true }, configured: allConfigured }, 'youtube'), false);
  assert.equal(wouldDisableLastWorkingProvider({ enabled: { jiosaavn: false, gaana: true, youtube: false }, configured: allConfigured }, 'gaana'), true);
  assert.equal(wouldDisableLastWorkingProvider({ enabled: allOff, configured: allConfigured }, 'youtube'), false);
});

test('with the real placeholders, only YouTube is usable, and only when its Admin switch is on', async () => {
  const { createJioSaavnProvider } = await import('./jiosaavnProvider.js');
  const { createGaanaProvider } = await import('./gaanaProvider.js');
  const { createYouTubeAdapter } = await import('./youtubeAdapter.js');
  const build = async (globalRows, deviceOn = true) => {
    const global = createGlobalProviderSettings({ client: fakeClient({ data: globalRows, error: null }), storage: memoryStorage() });
    if (globalRows) await global.load();
    const settings = createProviderSettings({ storage: memoryStorage(), global });
    settings.setExternalEnabled(deviceOn);
    const providers = [createYouTubeAdapter({}, { configured: true }), createGaanaProvider(), createJioSaavnProvider()];
    return createProviderManager({ providers, settings }).activeProviderIds();
  };
  assert.deepEqual(await build(rows(true, true, true)), ['youtube']);
  assert.deepEqual(await build(rows(true, true, true), false), ['youtube']); // device switch never covers YouTube
  assert.deepEqual(await build(rows(true, true, false)), []);
  assert.deepEqual(await build(null), []); // never loaded: fail safe
});
