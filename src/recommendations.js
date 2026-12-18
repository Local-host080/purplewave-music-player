// Personal recommendations built from the signed-in account's own favourites and listening history.
//
// Everything here is plain data in, plain data out. YouTube offers no personalised feed or "related
// artists" lookup (relatedToVideoId was removed from the Data API in 2023) and no audio similarity, so
// "related" means: the same artist, artists this account plays in the same listening sessions, and
// categories guessed from song titles. New tracks come from ordinary YouTube searches, which the caller
// caches because each one costs 100 of the key's 10,000 daily quota units.

const TOPIC_SUFFIX = /\s*-\s*topic$/i;
const CHANNEL_NOISE = /\s*(vevo|official|music|records|channel)\s*$/i;

// The channel name YouTube returns is the best artist hint it gives; tidy the usual decorations.
export function artistKey(track) {
  let name = String(track?.artist || '').trim().replace(TOPIC_SUFFIX, '');
  for (let i = 0; i < 2; i++) name = name.replace(CHANNEL_NOISE, '').trim();
  // Spacing and punctuation vary between channels ("The Weeknd", "TheWeekndVEVO"), so compare letters only.
  return name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

const displayArtist = track => String(track?.artist || '').replace(TOPIC_SUFFIX, '').trim();
// One search string per artist, shared by Next and the home screen so both hit the same cache entry.
export const artistQuery = track => (displayArtist(track) ? `${displayArtist(track)} songs` : '');

// Heuristic categories read from titles and channel names. YouTube search results carry no genre.
export const CATEGORY_KEYWORDS = {
  romantic: ['love', 'romantic', 'ishq', 'pyaar', 'pyar', 'dil'],
  sad: ['sad', 'broken', 'dard', 'judaai', 'alone'],
  party: ['party', 'dance', 'club', 'dj '],
  remix: ['remix', 'mashup'],
  lofi: ['lofi', 'lo-fi', 'slowed', 'reverb'],
  acoustic: ['acoustic', 'unplugged', 'piano'],
  punjabi: ['punjabi', 'bhangra'],
  bollywood: ['bollywood', 'film', 'movie', 'from "'],
  devotional: ['bhajan', 'aarti', 'devotional', 'mantra', 'worship'],
  'hip hop': ['rap', 'hip hop', 'hiphop', 'drill'],
  live: ['live', 'concert'],
};

export function categoriesOf(track) {
  const text = ` ${String(track?.title || '')} ${String(track?.artist || '')} `.toLowerCase();
  return Object.keys(CATEGORY_KEYWORDS).filter(name => CATEGORY_KEYWORDS[name].some(word => text.includes(word)));
}

const SESSION_GAP_MS = 45 * 60 * 1000;

// Rows that say nothing about taste: Together songs this device never had details for.
export const isPlaceholder = row => !row?.id || !row.title || row.title === 'Shared YouTube song' || artistKey(row) === 'purplewavetogether';

// history: newest first, rows { id, title, artist, playedAt }. favorites: { id, title, artist }.
// ignoreHistoryIds: songs whose plays should not count (starter picks the old Next button cycled through
// on its own); a favourite still counts.
export function buildTasteProfile({ history: allHistory = [], favorites = [], ignoreHistoryIds = [] } = {}) {
  const ignored = new Set(ignoreHistoryIds);
  const history = allHistory.filter(row => !isPlaceholder(row) && !ignored.has(row.id));
  const artists = new Map(); // key -> { name, plays, liked, lastPlayed }
  const categories = new Map();
  const related = new Map(); // artist key -> Map(other key -> count)
  const touch = (track, field, at = 0) => {
    const key = artistKey(track);
    if (!key) return null;
    const entry = artists.get(key) || { key, name: String(track.artist).replace(TOPIC_SUFFIX, '').trim(), plays: 0, liked: 0, lastPlayed: 0 };
    entry[field] += 1;
    entry.lastPlayed = Math.max(entry.lastPlayed, at);
    artists.set(key, entry);
    return key;
  };
  history.forEach(row => {
    touch(row, 'plays', Date.parse(row.playedAt) || 0);
    categoriesOf(row).forEach(c => categories.set(c, (categories.get(c) || 0) + 1));
  });
  favorites.forEach(row => {
    touch(row, 'liked');
    categoriesOf(row).forEach(c => categories.set(c, (categories.get(c) || 0) + 3));
  });
  // Artists played close together in one listening session count as related for this account.
  for (let i = 0; i + 1 < history.length; i++) {
    const a = artistKey(history[i]), b = artistKey(history[i + 1]);
    const gap = Math.abs((Date.parse(history[i].playedAt) || 0) - (Date.parse(history[i + 1].playedAt) || 0));
    if (!a || !b || a === b || gap > SESSION_GAP_MS) continue;
    for (const [x, y] of [[a, b], [b, a]]) {
      const links = related.get(x) || new Map();
      links.set(y, (links.get(y) || 0) + 1);
      related.set(x, links);
    }
  }
  const now = history.length ? Math.max(...history.map(r => Date.parse(r.playedAt) || 0)) : 0;
  const score = a => a.plays + a.liked * 4 + (now && now - a.lastPlayed < 7 * 864e5 ? 1 : 0);
  const rankedArtists = [...artists.values()].map(a => ({ ...a, score: score(a) })).sort((x, y) => y.score - x.score || x.name.localeCompare(y.name));
  return {
    artists: rankedArtists,
    categories: [...categories.entries()].map(([name, count]) => ({ name, score: count })).sort((x, y) => y.score - x.score || x.name.localeCompare(y.name)),
    related,
    recentIds: history.slice(0, 10).map(r => r.id),
    favoriteIds: new Set(favorites.map(f => f.id)),
    isEmpty: !history.length && !favorites.length,
  };
}

export function relatedArtists(profile, key) {
  return [...(profile?.related?.get(key) || new Map()).entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
}

// How well a candidate fits after `seed` for this account. Higher is better.
export function scoreCandidate(track, { seed, profile }) {
  const key = artistKey(track);
  const seedKey = artistKey(seed);
  let score = 0;
  if (key && key === seedKey) score += 5;
  if (key && relatedArtists(profile, seedKey).includes(key)) score += 3;
  const seedCats = categoriesOf(seed);
  score += categoriesOf(track).filter(c => seedCats.includes(c)).length;
  const fav = profile?.artists?.find(a => a.key === key);
  if (fav) score += Math.min(3, fav.score / 3);
  if (profile?.favoriteIds?.has(track.id)) score += 1;
  return score;
}

export function uniqueTracks(tracks) {
  const seen = new Set();
  return tracks.filter(t => t?.id && !seen.has(t.id) && seen.add(t.id));
}

// Picks the song to play after `seed` from `pool`. Skips the seed, unavailable videos and anything
// played recently; if that leaves nothing, recently played songs are allowed again (never the seed).
// Shuffle picks at random among the best few instead of always the best.
export function pickNext({ seed, pool, profile, recentIds = [], unavailableIds = [], shuffle = false, random = Math.random }) {
  const blocked = new Set(unavailableIds);
  const usable = uniqueTracks(pool).filter(t => t.id !== seed?.id && !blocked.has(t.id));
  const recent = new Set(recentIds);
  const fresh = usable.filter(t => !recent.has(t.id));
  const choices = (fresh.length ? fresh : usable)
    .map((track, index) => ({ track, index, score: scoreCandidate(track, { seed, profile }) }))
    .sort((a, b) => b.score - a.score || a.index - b.index);
  if (!choices.length) return null;
  if (!shuffle) return choices[0].track;
  const top = choices.slice(0, Math.min(8, choices.length));
  return top[Math.floor(random() * top.length)].track;
}

// Whether the pool has enough songs that fit `seed` that a YouTube search is not needed yet.
export function hasRelatedCandidates({ seed, pool, profile, recentIds = [] }) {
  const recent = new Set(recentIds);
  return pool.filter(t => t.id !== seed?.id && !recent.has(t.id) && scoreCandidate(t, { seed, profile }) >= 3).length >= 2;
}

// The YouTube searches the home screen needs, at most three, so a refresh stays within quota.
export function planHomeQueries(profile, lastPlayed) {
  if (!profile || profile.isEmpty) return [];
  const queries = [];
  const top = profile.artists[0];
  if (top) queries.push({ section: 'made', query: artistQuery({ artist: top.name }) });
  const lastKey = artistKey(lastPlayed);
  if (lastPlayed && lastKey && lastKey !== top?.key) queries.push({ section: 'because', query: artistQuery(lastPlayed) });
  const category = profile.categories[0]?.name;
  queries.push({ section: 'discover', query: category ? `new ${category} songs` : 'new music this week' });
  return queries;
}

// Home sections from the profile, the account's own lists and the searched tracks for each section.
export function buildHomeSections({ profile, history = [], favorites = [], searched = {}, lastPlayed = null, limit = 8 }) {
  const recentlyPlayed = uniqueTracks(history.filter(row => !isPlaceholder(row))).slice(0, limit);
  if (!profile || profile.isEmpty) return { empty: true, recentlyPlayed, madeForYou: [], because: null, artists: [], categories: [], discover: [] };
  const recent = new Set(profile.recentIds);
  const topKeys = new Set(profile.artists.slice(0, 5).map(a => a.key));
  const known = new Set(profile.artists.map(a => a.key));
  // Recently played songs go last rather than away, so a short history (or no YouTube results) still
  // leaves the account's own songs to show.
  const rank = (tracks, seed) => uniqueTracks(tracks)
    .map((t, i) => ({ t, i, s: scoreCandidate(t, { seed, profile }) - (recent.has(t.id) ? 100 : 0) })).sort((a, b) => b.s - a.s || a.i - b.i).map(x => x.t);
  const ownPicks = uniqueTracks([...favorites, ...history]).filter(t => topKeys.has(artistKey(t)));
  const madeForYou = rank([...(searched.made || []), ...ownPicks], profile.artists[0] ? { artist: profile.artists[0].name, title: '' } : null).slice(0, limit);
  const becauseSeed = lastPlayed || history[0] || null;
  const becauseTracks = becauseSeed ? rank([...(searched.because || []), ...(searched.made || []), ...ownPicks], becauseSeed).filter(t => t.id !== becauseSeed.id).slice(0, limit) : [];
  const discover = uniqueTracks(searched.discover || []).filter(t => !known.has(artistKey(t))).slice(0, limit);
  return {
    empty: false,
    madeForYou,
    because: becauseSeed && becauseTracks.length ? { seed: becauseSeed, tracks: becauseTracks } : null,
    artists: profile.artists.slice(0, 6),
    categories: profile.categories.slice(0, 6),
    recentlyPlayed,
    discover,
  };
}

// A small persistent cache for recommendation searches, so reloads do not spend quota again.
export function createSearchCache({ storage = globalThis.localStorage, key = 'pw-rec-search-cache-v1', ttlMs = 12 * 3600 * 1000, max = 40, now = () => Date.now() } = {}) {
  const read = () => { try { return JSON.parse(storage?.getItem(key)) || {}; } catch { return {}; } };
  return {
    get(query) {
      const hit = read()[query.toLowerCase()];
      return hit && hit.at + ttlMs > now() ? hit.tracks : null;
    },
    set(query, tracks) {
      const all = read();
      all[query.toLowerCase()] = { at: now(), tracks: tracks.slice(0, 12) };
      const entries = Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, max);
      try { storage?.setItem(key, JSON.stringify(Object.fromEntries(entries))); } catch { /* storage full: cache is optional */ }
    },
  };
}
