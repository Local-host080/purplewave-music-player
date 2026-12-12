// YouTube Data API v3 search provider.
//
// First adapter behind the PurpleWave provider interface. It only performs
// metadata search; playback stays on the official YouTube embedded player.
// Tracks keep the fields the app already uses (id, title, artist, duration,
// thumbnail) and add provider metadata so other providers can be normalised
// into the same shape later.
//
// Quota protection (default quota allows ~100 search.list calls/day):
//   - identical searches are served from an in-memory cache (TTL + size cap);
//   - concurrent identical searches share one request;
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
    album: '',
    duration: 'YouTube',
    thumbnail: thumbs.high?.url || thumbs.medium?.url || thumbs.default?.url || '',
    provider: YOUTUBE_PROVIDER_ID,
    providerTrackId: videoId,
    playbackType: 'youtube-embed',
    availability: 'available',
    sourceUrl: `https://www.youtube.com/watch?v=${videoId}`,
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
  const inFlight = new Map(); // normalised query -> Promise<tracks>
  let quotaBlockedUntil = 0;
  let lastError = null;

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
    return (body?.items || []).map(normalizeYouTubeSearchItem).filter(Boolean);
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
    if (inFlight.has(key)) return inFlight.get(key);
    const pending = request(term)
      .then(tracks => { writeCache(key, tracks); lastError = null; return tracks; })
      .catch(err => { lastError = err.code || 'unavailable'; throw err; })
      .finally(() => inFlight.delete(key));
    inFlight.set(key, pending);
    return pending;
  }

  function getProviderHealth() {
    if (!apiKey) return { provider: YOUTUBE_PROVIDER_ID, status: 'not_configured' };
    if (quotaBlockedUntil > now()) return { provider: YOUTUBE_PROVIDER_ID, status: 'quota_exceeded', retryAfter: quotaBlockedUntil };
    return { provider: YOUTUBE_PROVIDER_ID, status: lastError ? 'degraded' : 'ok' };
  }

  return {
    id: YOUTUBE_PROVIDER_ID,
    searchTracks,
    getProviderHealth,
    // YouTube tracks play through the official embed; no stream URL is resolved.
    getPlayableSource: trackId => ({ type: 'youtube-embed', videoId: trackId }),
    getArtwork: trackId => `https://i.ytimg.com/vi/${encodeURIComponent(trackId)}/hqdefault.jpg`,
  };
}
