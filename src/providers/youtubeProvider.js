// YouTube Data API v3 search. Metadata only; playback stays on the official
// YouTube embedded player.
//
// Quota protection (default quota allows ~100 search.list calls/day):
//   - identical searches are served from an in-memory cache (TTL + size cap);
//   - concurrent identical searches share one in-flight request; the entry is
//     removed when that request settles, so a failed search can be retried;
//   - after a quota error, further searches fail fast for a cooldown period
//     instead of spending more requests.

export const YOUTUBE_PROVIDER_ID = 'youtube';
const SEARCH_ENDPOINT = 'https://www.googleapis.com/youtube/v3/search';
const QUOTA_REASONS = new Set(['quotaExceeded', 'dailyLimitExceeded', 'rateLimitExceeded', 'userRateLimitExceeded']);

export class ProviderError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ProviderError';
    this.code = code; // 'not_configured' | 'quota_exceeded' | 'unavailable'
    this.provider = YOUTUBE_PROVIDER_ID;
  }
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

// YouTube returns HTML-escaped snippet titles ("Don&#39;t Stop"). Decode the
// common entities without touching the DOM so this stays safe and testable.
export function decodeHtmlEntities(text) {
  if (typeof text !== 'string' || !text.includes('&')) return text || '';
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code) => {
    if (code[0] === '#') {
      const value = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(value) && value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : match;
    }
    return ENTITIES[code.toLowerCase()] ?? match;
  });
}

export function normalizeSearchQuery(query) {
  return String(query || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function normalizeYouTubeSearchItem(item) {
  const videoId = item?.id?.videoId;
  const snippet = item?.snippet;
  if (typeof videoId !== 'string' || !/^[A-Za-z0-9_-]{11}$/.test(videoId) || !snippet) return null;
  const thumbs = snippet.thumbnails || {};
  return {
    id: videoId,
    title: decodeHtmlEntities(snippet.title),
    artist: decodeHtmlEntities(snippet.channelTitle),
    duration: 'YouTube',
    thumbnail: thumbs.high?.url || thumbs.medium?.url || thumbs.default?.url || '',
  };
}

function isQuotaError(status, body) {
  const reasons = (body?.error?.errors || []).map(e => e?.reason);
  return (status === 403 || status === 429) && reasons.some(r => QUOTA_REASONS.has(r));
}

export function createYouTubeProvider({
  apiKey,
  fetchImpl = (...args) => fetch(...args),
  now = () => Date.now(),
  cacheTtlMs = 30 * 60 * 1000,
  maxCacheEntries = 30,
  quotaCooldownMs = 60 * 60 * 1000,
  maxResults = 12,
} = {}) {
  const cache = new Map(); // normalised query -> { tracks, expiresAt }
  const inFlight = new Map(); // normalised query -> pending search promise
  let quotaBlockedUntil = 0;

  function readCache(key) {
    const hit = cache.get(key);
    if (!hit) return null;
    if (hit.expiresAt <= now()) { cache.delete(key); return null; }
    cache.delete(key); cache.set(key, hit); // refresh LRU order
    return hit.tracks;
  }

  function writeCache(key, tracks) {
    cache.delete(key);
    cache.set(key, { tracks, expiresAt: now() + cacheTtlMs });
    while (cache.size > maxCacheEntries) cache.delete(cache.keys().next().value);
  }

  async function request(term) {
    const url = new URL(SEARCH_ENDPOINT);
    url.search = new URLSearchParams({ part: 'snippet', q: term, type: 'video', videoCategoryId: '10', maxResults: String(maxResults), key: apiKey }).toString();
    let res, body;
    try {
      res = await fetchImpl(url.toString());
      body = await res.json().catch(() => null);
    } catch {
      throw new ProviderError('unavailable', 'Could not reach YouTube. Check your connection and try again.');
    }
    if (!res.ok) {
      if (isQuotaError(res.status, body)) {
        quotaBlockedUntil = now() + quotaCooldownMs;
        throw new ProviderError('quota_exceeded', 'YouTube search has reached its daily limit. Try again later — saved songs and your queue still work.');
      }
      throw new ProviderError('unavailable', 'YouTube search is temporarily unavailable. Please try again.');
    }
    // A 200 with an unreadable body or no items array is a broken response, not
    // "no results": fail it so it is never cached. An empty items array is valid.
    if (!body || typeof body !== 'object' || !Array.isArray(body.items)) {
      throw new ProviderError('unavailable', 'YouTube search is temporarily unavailable. Please try again.');
    }
    return body.items.map(normalizeYouTubeSearchItem).filter(Boolean);
  }

  async function searchTracks(query) {
    const term = String(query || '').trim();
    const key = normalizeSearchQuery(term);
    if (!key) return [];
    if (!apiKey) throw new ProviderError('not_configured', 'YouTube search is not configured in this deployment.');
    const cached = readCache(key);
    if (cached) return cached;
    if (quotaBlockedUntil > now()) {
      throw new ProviderError('quota_exceeded', 'YouTube search has reached its daily limit. Try again later — saved songs and your queue still work.');
    }
    const pending = inFlight.get(key);
    if (pending) return pending;
    const search = request(term)
      .then(tracks => { writeCache(key, tracks); return tracks; })
      .finally(() => inFlight.delete(key));
    inFlight.set(key, search);
    return search;
  }

  return { searchTracks };
}
