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
  assert.deepEqual(track, { id: 'dQw4w9WgXcQ', title: 'A & B', artist: "Chan's", duration: 'YouTube', thumbnail: 'https://img/dQw4w9WgXcQ' });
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

test('quota exhaustion is reported clearly and blocks further requests during cooldown', async () => {
  let t = 0;
  const fetchImpl = fakeFetch([jsonResponse(403, quotaBody), jsonResponse(200, { items: [] })]);
  const provider = createYouTubeProvider({ apiKey: 'k', fetchImpl, now: () => t, quotaCooldownMs: 5000 });
  await assert.rejects(provider.searchTracks('one'), { code: 'quota_exceeded' });
  await assert.rejects(provider.searchTracks('two'), { code: 'quota_exceeded' });
  assert.equal(fetchImpl.calls.length, 1);
  t = 5000;
  assert.deepEqual(await provider.searchTracks('two'), []);
  assert.equal(fetchImpl.calls.length, 2);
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
  assert.deepEqual(await provider.searchTracks('q'), []);
  assert.equal(fetchImpl.calls.length, 4);
});

test('a 200 response with invalid JSON is unavailable and not cached', async () => {
  const badJson = { ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token <'); } };
  const fetchImpl = fakeFetch([badJson, jsonResponse(200, { items: [item('aaaaaaaaaaa')] })]);
  const provider = createYouTubeProvider({ apiKey: 'k', fetchImpl });
  await assert.rejects(provider.searchTracks('q'), { name: 'ProviderError', code: 'unavailable' });
  assert.equal((await provider.searchTracks('q'))[0].id, 'aaaaaaaaaaa');
  assert.equal(fetchImpl.calls.length, 2);
});

test('null or malformed 200 bodies are unavailable, not cached, and do not trigger cooldown', async () => {
  const malformed = [null, 'oops', [], {}, { items: null }, { items: {} }, { items: 'x' }];
  for (const body of malformed) {
    const fetchImpl = fakeFetch([jsonResponse(200, body), jsonResponse(200, { items: [item('aaaaaaaaaaa')] })]);
    const provider = createYouTubeProvider({ apiKey: 'k', fetchImpl });
    await assert.rejects(provider.searchTracks('q'), { code: 'unavailable' }, `body: ${JSON.stringify(body)}`);
    assert.equal((await provider.searchTracks('q')).length, 1, `body: ${JSON.stringify(body)}`);
    assert.equal(fetchImpl.calls.length, 2);
  }
});

test('a malformed in-flight response rejects every waiter and can be retried', async () => {
  const fetchImpl = deferredFetch();
  const provider = createYouTubeProvider({ apiKey: 'k', fetchImpl });
  const first = provider.searchTracks('q');
  const second = provider.searchTracks('Q');
  await Promise.resolve();
  fetchImpl.calls[0].resolve(jsonResponse(200, null));
  await assert.rejects(first, { code: 'unavailable' });
  await assert.rejects(second, { code: 'unavailable' });
  const retry = provider.searchTracks('q');
  await Promise.resolve();
  assert.equal(fetchImpl.calls.length, 2);
  fetchImpl.calls[1].resolve(jsonResponse(200, { items: [] }));
  assert.deepEqual(await retry, []);
});

test('a valid empty items array is a successful, cached empty result', async () => {
  const fetchImpl = fakeFetch([jsonResponse(200, { kind: 'youtube#searchListResponse', items: [] })]);
  const provider = createYouTubeProvider({ apiKey: 'k', fetchImpl });
  assert.deepEqual(await provider.searchTracks('nothing here'), []);
  assert.deepEqual(await provider.searchTracks('nothing here'), []);
  assert.equal(fetchImpl.calls.length, 1);
});

test('missing API key fails without a network request; blank query is a no-op', async () => {
  const fetchImpl = fakeFetch([jsonResponse(200, { items: [] })]);
  const provider = createYouTubeProvider({ apiKey: '', fetchImpl });
  await assert.rejects(provider.searchTracks('x'), { code: 'not_configured' });
  assert.deepEqual(await createYouTubeProvider({ apiKey: 'k', fetchImpl }).searchTracks('   '), []);
  assert.equal(fetchImpl.calls.length, 0);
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

function deferredFetch() {
  const calls = [];
  const fn = url => new Promise((resolve, reject) => calls.push({ url, resolve, reject }));
  fn.calls = calls;
  return fn;
}

test('concurrent identical searches share one in-flight request', async () => {
  const fetchImpl = deferredFetch();
  const provider = createYouTubeProvider({ apiKey: 'k', fetchImpl });
  const first = provider.searchTracks('Lo-Fi Beats');
  const second = provider.searchTracks('  lo-fi   BEATS ');
  await Promise.resolve();
  assert.equal(fetchImpl.calls.length, 1);
  fetchImpl.calls[0].resolve(jsonResponse(200, { items: [item('aaaaaaaaaaa')] }));
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a.length, 1);
  assert.deepEqual(b, a);
  assert.deepEqual(await provider.searchTracks('lo-fi beats'), a);
  assert.equal(fetchImpl.calls.length, 1);
});

test('concurrent different searches make independent requests', async () => {
  const fetchImpl = deferredFetch();
  const provider = createYouTubeProvider({ apiKey: 'k', fetchImpl });
  const one = provider.searchTracks('one');
  const two = provider.searchTracks('two');
  await Promise.resolve();
  assert.equal(fetchImpl.calls.length, 2);
  fetchImpl.calls[1].resolve(jsonResponse(200, { items: [item('bbbbbbbbbbb')] }));
  fetchImpl.calls[0].reject(new Error('offline'));
  assert.equal((await two)[0].id, 'bbbbbbbbbbb');
  await assert.rejects(one, { code: 'unavailable' });
});

test('a failed in-flight search rejects every waiter and can be retried', async () => {
  const fetchImpl = deferredFetch();
  const provider = createYouTubeProvider({ apiKey: 'k', fetchImpl });
  const first = provider.searchTracks('retry me');
  const second = provider.searchTracks('Retry Me');
  await Promise.resolve();
  fetchImpl.calls[0].resolve(jsonResponse(500, {}));
  await assert.rejects(first, { code: 'unavailable' });
  await assert.rejects(second, { code: 'unavailable' });
  const retry = provider.searchTracks('retry me');
  await Promise.resolve();
  assert.equal(fetchImpl.calls.length, 2);
  fetchImpl.calls[1].resolve(jsonResponse(200, { items: [item('ccccccccccc')] }));
  assert.equal((await retry)[0].id, 'ccccccccccc');
});

test('a quota error on a shared in-flight search starts the cooldown for all waiters', async () => {
  const fetchImpl = deferredFetch();
  const provider = createYouTubeProvider({ apiKey: 'k', fetchImpl, now: () => 0 });
  const first = provider.searchTracks('q');
  const second = provider.searchTracks('Q');
  await Promise.resolve();
  fetchImpl.calls[0].resolve(jsonResponse(403, quotaBody));
  await assert.rejects(first, { code: 'quota_exceeded' });
  await assert.rejects(second, { code: 'quota_exceeded' });
  await assert.rejects(provider.searchTracks('q'), { code: 'quota_exceeded' });
  assert.equal(fetchImpl.calls.length, 1);
});
