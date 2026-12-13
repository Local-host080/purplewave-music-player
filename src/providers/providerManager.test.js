import test from 'node:test';
import assert from 'node:assert/strict';
import { createProviderManager, PROVIDER_PRIORITY } from './providerManager.js';
import { createProviderSettings } from './providerSettings.js';
import { ProviderError } from './providerError.js';
import { createTrack, parseTrackId, isSameRecording, dedupeTracks } from './trackModel.js';
import { createJioSaavnProvider } from './jiosaavnProvider.js';
import { createGaanaProvider } from './gaanaProvider.js';
import { createYouTubeAdapter, fromYouTubeTrack } from './youtubeAdapter.js';

const make = (provider, overrides = {}) => createTrack({
  provider, providerTrackId: `${provider}-1`, title: 'Tum Hi Ho', artist: 'Arijit Singh',
  durationSec: 262, playbackType: 'audio-stream', ...overrides,
});

function memoryStorage() {
  const data = new Map();
  return { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
}

function fakeProvider(id, log, overrides = {}) {
  return {
    id,
    isConfigured: () => true,
    search: async () => { log.push(`${id}:search`); return [make(id)]; },
    resolvePlayback: async () => { log.push(`${id}:resolve`); return { id }; },
    ...overrides,
  };
}

function setup(overrides = {}, options = {}) {
  const log = [];
  const settings = createProviderSettings({ storage: memoryStorage() });
  const providers = ['youtube', 'gaana', 'jiosaavn'].map(id => fakeProvider(id, log, overrides[id]));
  const manager = createProviderManager({ providers, settings, ...options });
  return { log, settings, manager };
}

const ok = async () => {};
const failing = (...ids) => async reference => {
  if (ids.includes(reference.id)) throw new ProviderError('playback_failed', 'no', reference.id);
};
const throws = code => async () => { throw new ProviderError(code, code); };

test('priority is JioSaavn, then Gaana, then YouTube, and cannot be changed', () => {
  assert.deepEqual([...PROVIDER_PRIORITY], ['jiosaavn', 'gaana', 'youtube']);
  assert.ok(Object.isFrozen(PROVIDER_PRIORITY));
});

test('plays from the first provider whatever order providers are registered in', async () => {
  const { manager } = setup();
  const result = await manager.play(make('youtube'), { startPlayback: ok });
  assert.equal(result.provider, 'jiosaavn');
});

test('falls back in order when playback fails', async () => {
  const { manager, log } = setup();
  const result = await manager.play(make('jiosaavn'), { startPlayback: failing('jiosaavn', 'gaana') });
  assert.equal(result.provider, 'youtube');
  assert.deepEqual(log, ['jiosaavn:resolve', 'gaana:search', 'gaana:resolve', 'youtube:search', 'youtube:resolve']);
});

test('switching the external providers off leaves only YouTube and calls nothing else', async () => {
  const { manager, settings, log } = setup();
  settings.setExternalEnabled(false);
  assert.deepEqual(manager.activeProviderIds(), ['youtube']);
  const result = await manager.play(make('youtube'), { startPlayback: ok });
  assert.equal(result.provider, 'youtube');
  assert.deepEqual(log, ['youtube:resolve']);
  settings.setExternalEnabled(true);
  assert.deepEqual(manager.activeProviderIds(), ['jiosaavn', 'gaana', 'youtube']);
});

test('switching off during an attempt releases it and moves on to YouTube', async () => {
  const { manager, settings, log } = setup();
  const signals = [];
  const result = await manager.play(make('youtube'), {
    startPlayback: async (reference, { signal }) => {
      signals.push(signal);
      if (reference.id === 'jiosaavn') settings.setExternalEnabled(false);
    },
  });
  assert.equal(result.provider, 'youtube');
  assert.equal(signals[0].aborted, true);
  assert.ok(!log.includes('gaana:search'));
});

test('the off switch is remembered and survives a storage that refuses writes', () => {
  const storage = memoryStorage();
  createProviderSettings({ storage }).setExternalEnabled(false);
  assert.equal(createProviderSettings({ storage }).externalEnabled(), false);

  const blocked = createProviderSettings({ storage: { getItem: () => null, setItem: () => { throw new Error('full'); } } });
  blocked.setExternalEnabled(false);
  assert.equal(blocked.externalEnabled(), false);
  assert.equal(blocked.isEnabled('youtube'), true);
});

test('a search error falls through to the next provider', async () => {
  const { manager } = setup({ jiosaavn: { search: throws('unavailable') } });
  const result = await manager.play(make('youtube'), { startPlayback: ok });
  assert.equal(result.provider, 'gaana');
});

test('a near-miss is never substituted', async () => {
  const { manager } = setup({
    jiosaavn: { search: async () => [make('jiosaavn', { title: 'Tum Hi Ho (Remix)' })] },
    gaana: { search: async () => [make('gaana', { durationSec: 300 })] },
  });
  const result = await manager.play(make('youtube'), { startPlayback: ok });
  assert.equal(result.provider, 'youtube');
});

test('a hung provider times out, then is skipped while cooling down', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let calls = 0;
  const { manager } = setup({ jiosaavn: { resolvePlayback: () => { calls += 1; return new Promise(() => {}); } } }, { timeoutMs: 100 });
  const first = manager.play(make('jiosaavn'), { startPlayback: ok });
  await new Promise(setImmediate);
  t.mock.timers.tick(100);
  assert.equal((await first).provider, 'gaana');
  await manager.play(make('jiosaavn'), { startPlayback: ok });
  assert.equal(calls, 1);
});

test('an expired stream is re-resolved exactly once', async () => {
  const { manager, log } = setup();
  const result = await manager.play(make('jiosaavn'), {
    startPlayback: async reference => { if (reference.id === 'jiosaavn') throw new ProviderError('stream_expired', 'old'); },
  });
  assert.equal(result.provider, 'gaana');
  assert.equal(log.filter(entry => entry === 'jiosaavn:resolve').length, 2);
});

test('when everything fails each provider is tried once and Retry clears cooldowns', async () => {
  const { manager, log } = setup({ jiosaavn: { resolvePlayback: throws('unavailable') } });
  const track = make('jiosaavn');
  const startPlayback = failing('gaana', 'youtube');
  await assert.rejects(manager.play(track, { startPlayback }), error => {
    assert.equal(error.code, 'all_failed');
    assert.deepEqual(error.failures.map(f => f.provider), ['jiosaavn', 'gaana', 'youtube']);
    return true;
  });
  log.length = 0;
  await assert.rejects(manager.play(track, { startPlayback, retry: true }), error => error.failures.length === 3);
  assert.equal(log.filter(entry => entry === 'youtube:resolve').length, 1);
});

test('blocked autoplay stops without trying other providers', async () => {
  const { manager, log } = setup();
  await assert.rejects(manager.play(make('jiosaavn'), { startPlayback: throws('autoplay_blocked') }), { code: 'autoplay_blocked' });
  assert.deepEqual(log, ['jiosaavn:resolve']);
});

test('a newer request cancels the older one', async () => {
  const { manager } = setup();
  let firstSignal;
  const first = manager.play(make('jiosaavn'), {
    startPlayback: (reference, { signal }) => { firstSignal = signal; return new Promise(() => {}); },
  });
  const rejected = assert.rejects(first, { code: 'cancelled' });
  await new Promise(setImmediate);
  const second = await manager.play(make('jiosaavn'), { startPlayback: ok });
  await rejected;
  assert.equal(second.provider, 'jiosaavn');
  assert.equal(firstSignal.aborted, true);
});

test('a manual choice tries only that provider', async () => {
  const { manager, log } = setup();
  const result = await manager.play(make('youtube'), { startPlayback: ok, onlyProvider: 'gaana' });
  assert.equal(result.provider, 'gaana');
  assert.deepEqual(log, ['gaana:search', 'gaana:resolve']);
});

test('the Phase 2 placeholders are never called', async () => {
  const youtube = createYouTubeAdapter({ searchTracks: async () => [] }, { configured: true });
  const manager = createProviderManager({
    providers: [createJioSaavnProvider(), createGaanaProvider(), youtube],
    settings: createProviderSettings({ storage: memoryStorage() }),
  });
  assert.deepEqual(manager.activeProviderIds(), ['youtube']);
});

test('rejects invalid metadata and never keeps a stream URL', () => {
  assert.equal(make('spotify'), null);
  assert.equal(make('gaana', { title: '  ' }), null);
  assert.equal(make('gaana', { playbackType: 'download' }), null);
  assert.equal(make('gaana', { durationSec: 'YouTube' }).durationSec, null);
  assert.ok(!('streamUrl' in make('gaana', { streamUrl: 'https://x' })));
});

test('reads both new ids and the bare YouTube ids already saved', () => {
  assert.deepEqual(parseTrackId('dQw4w9WgXcQ'), { provider: 'youtube', providerTrackId: 'dQw4w9WgXcQ' });
  assert.deepEqual(parseTrackId('gaana:abc'), { provider: 'gaana', providerTrackId: 'abc' });
  assert.equal(parseTrackId('spotify:abc'), null);
  assert.equal(parseTrackId('short'), null);
});

test('adapts an existing YouTube track', () => {
  const track = fromYouTubeTrack({ id: 'dQw4w9WgXcQ', title: 'T', artist: 'A', duration: 'YouTube', thumbnail: 'i' });
  assert.equal(track.id, 'youtube:dQw4w9WgXcQ');
  assert.equal(track.durationSec, null);
  assert.equal(track.playbackType, 'youtube-iframe');
});

test('matching ignores noise but keeps different recordings apart', () => {
  const base = make('youtube');
  assert.ok(isSameRecording(base, make('gaana', { title: 'Tum Hi Ho (From "Aashiqui 2")', artist: 'Mithoon, Arijit Singh', durationSec: 264 })));
  assert.ok(isSameRecording(base, make('gaana', { title: 'TUM HI HO!', artist: 'Arijit Singh - Topic' })));
  for (const other of [{ title: 'Tum Hi Ho - Remix' }, { title: 'Tum Hi Ho (Live)' }, { artist: 'Someone Else' }, { durationSec: 270 }, { durationSec: null }]) {
    assert.ok(!isSameRecording(base, make('gaana', other)), JSON.stringify(other));
  }
});

test('duplicates collapse to the highest-priority provider', () => {
  const result = dedupeTracks([make('youtube'), make('gaana'), make('jiosaavn'), make('gaana', { title: 'Other' })]);
  assert.deepEqual(result.map(t => t.id), ['jiosaavn:jiosaavn-1', 'gaana:gaana-1']);
});
