import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createYouTubeProvider,
  decodeHtmlEntities,
  normalizeSearchQuery,
  normalizeYouTubeSearchItem,
} from './youtubeProvider.js';

const item = (videoId, title = 'Song', channelTitle = 'Artist') => ({
  id: { videoId },
  snippet: { title, channelTitle, thumbnails: { high: { url: `https://img/${videoId}` } } },
});

function jsonResponse(status, body) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

function fakeFetch(responses) {
  const calls = [];
  const fn = async url => {
    calls.push(url);
    const next = responses.length > 1 ? responses.shift() : responses[0];
    if (next instanceof Error) throw next;
    return next;
  };
  fn.calls = calls;
  return fn;
}

const quotaBody = { error: { code: 403, errors: [{ reason: 'quotaExceeded' }] } };

test('decodes HTML entities in YouTube titles', () => {
  assert.equal(decodeHtmlEntities('Don&#39;t Stop &amp; Go &quot;Live&quot; &#x2764;'), 'Don\'t Stop & Go "Live" ❤');
  assert.equal(decodeHtmlEntities('&bogus; stays'), '&bogus; stays');
  assert.equal(decodeHtmlEntities(undefined), '');
});

test('normalises search items and rejects malformed ids', () => {
  const track = normalizeYouTubeSearchItem(item('dQw4w9WgXcQ', 'A &amp; B', 'Chan&#39;s'));
  assert.deepEqual(
    { id: track.id, title: track.title, artist: track.artist, thumbnail: track.thumbnail, provider: track.provider, playbackType: track.playbackType, sourceUrl: track.sourceUrl },
    { id: 'dQw4w9WgXcQ', title: 'A & B', artist: "Chan's", thumbnail: 'https://img/dQw4w9WgXcQ', provider: 'youtube', playbackType: 'youtube-embed', sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
  );
  assert.equal(normalizeYouTubeSearchItem(item('bad')), null);
  assert.equal(normalizeYouTubeSearchItem({ id: { channelId: 'x' }, snippet: {} }), null);
});

test('normalises queries for cache keys', () => {
  assert.equal(normalizeSearchQuery('  Arijit   SINGH '), 'arijit singh');
});

test('serves repeated and differently-spaced searches from cache', async () => {
  const fetchImpl = fakeFetch([jsonResponse(200, { items: [item('aaaaaaaaaaa')] })]);
  const provider = createYouTubeProvider({ apiKey: 'k', fetchImpl });
  const first = await provider.searchTracks('Lofi beats');
  const second = await provider.searchTracks('  lofi   BEATS ');
  assert.equal(fetchImpl.calls.length, 1);
  assert.equal(second, first);
});

test('cache entries expire after the TTL', async () => {
  let t = 0;
  const fetchImpl = fakeFetch([jsonResponse(200, { items: [item('aaaaaaaaaaa')] })]);
  const provider = createYouTubeProvider({ apiKey: 'k', fetchImpl, now: () => t, cacheTtlMs: 1000 });
  await provider.searchTracks('x');
  t = 999; await provider.searchTracks('x');
  t = 1000; await provider.searchTracks('x');
  assert.equal(fetchImpl.calls.length, 2);
});

test('cache is bounded and evicts least-recently-used queries', async () => {
  const fetchImpl = fakeFetch([jsonResponse(200, { items: [] })]);
  const provider = createYouTubeProvider({ apiKey: 'k', fetchImpl, maxCacheEntries: 2 });
  await provider.searchTracks('a');
  await provider.searchTracks('b');
  await provider.searchTracks('a'); // refresh a
  await provider.searchTracks('c'); // evicts b
  await provider.searchTracks('a');
  assert.equal(fetchImpl.calls.length, 3);
  await provider.searchTracks('b');
  assert.equal(fetchImpl.calls.length, 4);
});

test('concurrent identical searches share one request', async () => {
  const fetchImpl = fakeFetch([jsonResponse(200, { items: [item('aaaaaaaaaaa')] })]);
  const provider = createYouTubeProvider({ apiKey: 'k', fetchImpl });
  const [a, b] = await Promise.all([provider.searchTracks('same'), provider.searchTracks('SAME')]);
  assert.equal(fetchImpl.calls.length, 1);
  assert.equal(a, b);
});

test('quota exhaustion is reported clearly and blocks further requests during cooldown', async () => {
  let t = 0;
  const fetchImpl = fakeFetch([jsonResponse(403, quotaBody), jsonResponse(200, { items: [] })]);
  const provider = createYouTubeProvider({ apiKey: 'k', fetchImpl, now: () => t, quotaCooldownMs: 5000 });
  await assert.rejects(provider.searchTracks('one'), { code: 'quota_exceeded' });
  await assert.rejects(provider.searchTracks('two'), { code: 'quota_exceeded' });
  assert.equal(fetchImpl.calls.length, 1);
  assert.equal(provider.getProviderHealth().status, 'quota_exceeded');
  t = 5000;
  assert.deepEqual(await provider.searchTracks('two'), []);
  assert.equal(fetchImpl.calls.length, 2);
  assert.equal(provider.getProviderHealth().status, 'ok');
});

test('cached results still work while quota is exhausted', async () => {
  const fetchImpl = fakeFetch([jsonResponse(200, { items: [item('aaaaaaaaaaa')] }), jsonResponse(403, quotaBody)]);
  const provider = createYouTubeProvider({ apiKey: 'k', fetchImpl });
  await provider.searchTracks('cached');
  await assert.rejects(provider.searchTracks('new'), { code: 'quota_exceeded' });
  assert.equal((await provider.searchTracks('cached')).length, 1);
});

test('non-quota failures are not cached and do not trigger cooldown', async () => {
  const fetchImpl = fakeFetch([jsonResponse(500, {}), new Error('offline'), jsonResponse(403, { error: { errors: [{ reason: 'forbidden' }] } }), jsonResponse(200, { items: [] })]);
  const provider = createYouTubeProvider({ apiKey: 'k', fetchImpl });
  await assert.rejects(provider.searchTracks('q'), { code: 'unavailable' });
  await assert.rejects(provider.searchTracks('q'), { code: 'unavailable' });
  await assert.rejects(provider.searchTracks('q'), { code: 'unavailable' });
  assert.equal(provider.getProviderHealth().status, 'degraded');
  assert.deepEqual(await provider.searchTracks('q'), []);
  assert.equal(fetchImpl.calls.length, 4);
});

test('missing API key fails without a network request; blank query is a no-op', async () => {
  const fetchImpl = fakeFetch([jsonResponse(200, { items: [] })]);
  const provider = createYouTubeProvider({ apiKey: '', fetchImpl });
  await assert.rejects(provider.searchTracks('x'), { code: 'not_configured' });
  assert.deepEqual(await createYouTubeProvider({ apiKey: 'k', fetchImpl }).searchTracks('   '), []);
  assert.equal(fetchImpl.calls.length, 0);
  assert.equal(provider.getProviderHealth().status, 'not_configured');
});

test('request uses the existing search parameters', async () => {
  const fetchImpl = fakeFetch([jsonResponse(200, { items: [] })]);
  await createYouTubeProvider({ apiKey: 'k', fetchImpl }).searchTracks(' Lata  Mangeshkar ');
  const url = new URL(fetchImpl.calls[0]);
  assert.equal(url.searchParams.get('q'), 'Lata  Mangeshkar');
  assert.equal(url.searchParams.get('type'), 'video');
  assert.equal(url.searchParams.get('videoCategoryId'), '10');
  assert.equal(url.searchParams.get('maxResults'), '12');
});
