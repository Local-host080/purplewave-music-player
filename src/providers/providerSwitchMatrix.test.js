// All eight JioSaavn / Gaana / YouTube switch combinations, run through the real shared-switch
// loader, the device settings and the provider manager together, plus the failure scenarios.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createProviderManager, PROVIDER_PRIORITY } from './providerManager.js';
import { createProviderSettings } from './providerSettings.js';
import { createGlobalProviderSettings } from './globalProviderSettings.js';
import { ProviderError } from './providerError.js';
import { createTrack } from './trackModel.js';
import { createJioSaavnProvider } from './jiosaavnProvider.js';
import { createGaanaProvider } from './gaanaProvider.js';

const COMBINATIONS = [0, 1, 2, 3, 4, 5, 6, 7].map(bits => ({
  jiosaavn: Boolean(bits & 4),
  gaana: Boolean(bits & 2),
  youtube: Boolean(bits & 1),
}));
const label = on => PROVIDER_PRIORITY.map(id => `${id} ${on[id] ? 'ON' : 'OFF'}`).join(', ');
const onlyOn = on => PROVIDER_PRIORITY.filter(id => on[id]);

const track = createTrack({ provider: 'youtube', providerTrackId: 'dQw4w9WgXcQ', title: 'Tum Hi Ho', artist: 'Arijit Singh', durationSec: 262, playbackType: 'youtube-iframe' });
const same = id => createTrack({ provider: id, providerTrackId: `${id}-1`, title: 'Tum Hi Ho', artist: 'Arijit Singh', durationSec: 262, playbackType: 'audio-stream' });

function memoryStorage() {
  const data = new Map();
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
}

// Shared switches as the server would send them.
async function sharedSwitches(on) {
  const client = { from: () => ({ select: async () => ({ data: PROVIDER_PRIORITY.map(provider_id => ({ provider_id, enabled: on[provider_id] })), error: null }) }) };
  const global = createGlobalProviderSettings({ client, storage: memoryStorage() });
  assert.deepEqual(await global.load(), { ok: true });
  return global;
}

// failure: how the provider misbehaves. Missing means it works.
function fakeProvider(id, log, { configured = true, failure } = {}) {
  return {
    id,
    isConfigured: () => configured,
    search: async () => {
      log.push(`${id}:search`);
      if (failure === 'invalid_search') return [{}];
      if (failure === 'malformed_search') return null;
      return [same(id)];
    },
    resolvePlayback: async () => {
      log.push(`${id}:resolve`);
      if (failure === 'timeout') return new Promise(() => {});
      if (failure === 'unavailable') throw new ProviderError('unavailable', 'down', id);
      if (failure === 'no_url') return null;
      return { id };
    },
  };
}

async function build(on, behaviour = {}, { timeoutMs = 25 } = {}) {
  const log = [];
  const started = [];
  const global = await sharedSwitches(on);
  const settings = createProviderSettings({ storage: memoryStorage(), global });
  const providers = ['youtube', 'gaana', 'jiosaavn'].map(id => fakeProvider(id, log, behaviour[id]));
  const manager = createProviderManager({ providers, settings, timeoutMs });
  const startPlayback = async reference => {
    started.push(reference?.id ?? null);
    if (behaviour[reference?.id]?.failure === 'start_fails') throw new ProviderError('playback_failed', 'cannot start', reference.id);
  };
  return { manager, log, started, startPlayback };
}

for (const on of COMBINATIONS) {
  test(`all configured and available (${label(on)}): the first switched-on provider plays`, async () => {
    const { manager, log, started, startPlayback } = await build(on);
    assert.deepEqual(manager.activeProviderIds(), onlyOn(on));
    const expected = onlyOn(on)[0];
    if (!expected) {
      await assert.rejects(manager.play(track, { startPlayback }), error => error.code === 'all_failed' && error.failures.length === 0);
      assert.deepEqual(log, []);
      assert.deepEqual(started, []);
      return;
    }
    const result = await manager.play(track, { startPlayback });
    assert.equal(result.provider, expected);
    assert.deepEqual(started, [expected]);
    for (const id of PROVIDER_PRIORITY.filter(other => !on[other])) assert.ok(!log.some(line => line.startsWith(`${id}:`)), `${id} is off and must not be called`);
  });
}

const FAILURES = ['timeout', 'unavailable', 'invalid_search', 'malformed_search', 'no_url', 'start_fails'];

for (const on of COMBINATIONS) {
  for (const failure of FAILURES) {
    test(`first switched-on provider fails with ${failure} (${label(on)}): next switched-on provider plays`, async () => {
      const enabled = onlyOn(on);
      const [first, ...rest] = enabled;
      // The track's own provider is YouTube, so search-based failures only apply to the others.
      const searchOnly = failure === 'invalid_search' || failure === 'malformed_search';
      const applies = first && !(first === 'youtube' && searchOnly);
      const { manager, log, started, startPlayback } = await build(on, applies ? { [first]: { failure } } : {});
      if (!first) {
        await assert.rejects(manager.play(track, { startPlayback }), error => error.code === 'all_failed');
        return;
      }
      const expected = applies ? rest[0] : first;
      if (!expected) {
        await assert.rejects(manager.play(track, { startPlayback }), error => error.code === 'all_failed' && error.failures.length === 1 && error.failures[0].provider === first);
        assert.ok(!started.includes(first) || failure === 'start_fails');
        return;
      }
      const result = await manager.play(track, { startPlayback });
      assert.equal(result.provider, expected);
      assert.equal(started.at(-1), expected);
      // Providers that are off are never called, whatever fails.
      for (const id of PROVIDER_PRIORITY.filter(other => !on[other])) assert.ok(!log.some(line => line.startsWith(`${id}:`)));
    });
  }
}

test('every switched-on provider failing reports all_failed with one failure each, in priority order', async () => {
  const { manager, startPlayback } = await build(
    { jiosaavn: true, gaana: true, youtube: true },
    { jiosaavn: { failure: 'timeout' }, gaana: { failure: 'invalid_search' }, youtube: { failure: 'unavailable' } },
  );
  await assert.rejects(manager.play(track, { startPlayback }), error => {
    assert.equal(error.code, 'all_failed');
    assert.deepEqual(error.failures.map(f => f.provider), ['jiosaavn', 'gaana', 'youtube']);
    assert.deepEqual(error.failures.map(f => f.code), ['timeout', 'no_match', 'unavailable']);
    return true;
  });
});

for (const on of COMBINATIONS) {
  test(`JioSaavn and Gaana enabled but unconfigured (${label(on)}): only YouTube can play, and only if it is on`, async () => {
    const global = await sharedSwitches(on);
    const log = [];
    const providers = [createJioSaavnProvider(), createGaanaProvider(), fakeProvider('youtube', log)];
    const manager = createProviderManager({ providers, settings: createProviderSettings({ storage: memoryStorage(), global }) });
    const started = [];
    const startPlayback = async reference => { started.push(reference.id); };
    assert.deepEqual(manager.activeProviderIds(), on.youtube ? ['youtube'] : []);
    if (on.youtube) {
      assert.equal((await manager.play(track, { startPlayback })).provider, 'youtube');
      assert.deepEqual(started, ['youtube']);
    } else {
      await assert.rejects(manager.play(track, { startPlayback }), error => error.code === 'all_failed' && error.failures.length === 0);
      assert.deepEqual(log, []);
    }
  });
}

test('an unconfigured provider is skipped even when the failing one before it is configured', async () => {
  const log = [];
  const global = await sharedSwitches({ jiosaavn: true, gaana: true, youtube: true });
  const providers = [fakeProvider('jiosaavn', log, { failure: 'unavailable' }), { ...fakeProvider('gaana', log), isConfigured: () => false }, fakeProvider('youtube', log)];
  const manager = createProviderManager({ providers, settings: createProviderSettings({ storage: memoryStorage(), global }) });
  const result = await manager.play(track, { startPlayback: async () => {} });
  assert.equal(result.provider, 'youtube');
  assert.ok(!log.some(line => line.startsWith('gaana:')));
});

test('shared settings that never loaded leave every provider off', async () => {
  const log = [];
  const client = { from: () => ({ select: async () => ({ data: null, error: { message: 'offline' } }) }) };
  const global = createGlobalProviderSettings({ client, storage: memoryStorage() });
  assert.deepEqual(await global.load(), { ok: false });
  const providers = ['jiosaavn', 'gaana', 'youtube'].map(id => fakeProvider(id, log));
  const manager = createProviderManager({ providers, settings: createProviderSettings({ storage: memoryStorage(), global }) });
  assert.deepEqual(manager.activeProviderIds(), []);
  await assert.rejects(manager.play(track, { startPlayback: async () => {} }), error => error.code === 'all_failed');
  assert.deepEqual(log, []);
});

test('the device switch turns off JioSaavn and Gaana but never YouTube, on top of the shared switches', async () => {
  const global = await sharedSwitches({ jiosaavn: true, gaana: true, youtube: true });
  const settings = createProviderSettings({ storage: memoryStorage(), global });
  const providers = ['jiosaavn', 'gaana', 'youtube'].map(id => fakeProvider(id, []));
  const manager = createProviderManager({ providers, settings });
  assert.deepEqual(manager.activeProviderIds(), ['jiosaavn', 'gaana', 'youtube']);
  settings.setExternalEnabled(false);
  assert.deepEqual(manager.activeProviderIds(), ['youtube']);
});

test('a shared switch changed after a load applies to the next play without rebuilding anything', async () => {
  let rows = { jiosaavn: true, gaana: true, youtube: true };
  const client = { from: () => ({ select: async () => ({ data: PROVIDER_PRIORITY.map(provider_id => ({ provider_id, enabled: rows[provider_id] })), error: null }) }) };
  const global = createGlobalProviderSettings({ client, storage: memoryStorage() });
  await global.load();
  const log = [];
  const providers = ['jiosaavn', 'gaana', 'youtube'].map(id => fakeProvider(id, log));
  const manager = createProviderManager({ providers, settings: createProviderSettings({ storage: memoryStorage(), global }) });
  assert.equal((await manager.play(track, { startPlayback: async () => {} })).provider, 'jiosaavn');
  rows = { jiosaavn: false, gaana: true, youtube: true };
  await global.load();
  assert.equal((await manager.play(track, { startPlayback: async () => {} })).provider, 'gaana');
});
