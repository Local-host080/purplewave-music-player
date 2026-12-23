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

// Record labels and film studios upload songs by hundreds of singers, so their channel name says nothing
// about taste: they are never shown as a favourite artist or searched for by name.
const LABEL_KEYS = /^(tseries|saregama|sonymusic|zeemusic|yrf|tips|ishtar|venus|shemaroo|erosnow|ultra(music|bollywood)|speedrecords|whitehill|desimusicfactory|adityamusic|lahari|universalmusic|warnermusic|timesmusic)/;
export const isLabel = track => LABEL_KEYS.test(artistKey(track));

const TITLE_NOISE = new Set(['official', 'music', 'video', 'audio', 'lyric', 'lyrics', 'lyrical', 'visualizer', 'visualiser', 'full', 'song', 'songs', 'hd', 'hq', '4k', 'with', 'version']);
const tidy = text => text.replace(/[()[\]{}]/g, ' ').replace(/[\p{L}\p{M}\p{N}]+/gu, word => (TITLE_NOISE.has(word.toLowerCase()) ? ' ' : word)).replace(/\s+/g, ' ').trim();
// Home compares the same few hundred titles many times over, so each is taken apart once.
const partsOf = new Map();
const titleParts = track => {
  const title = String(track?.title || '');
  if (!partsOf.has(title)) {
    if (partsOf.size >= 2000) partsOf.clear();
    partsOf.set(title, title.split('|').map(tidy).filter(part => /\p{L}/u.test(part)));
  }
  return partsOf.get(title);
};

// The same song is often uploaded several times ("Yellow", "Coldplay - Yellow (Official Video)").
export function songKey(track) {
  const letters = text => text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
  const own = artistKey(track);
  const names = (titleParts(track)[0] || '').split(/\s[-–—]\s/).map(letters).filter(Boolean);
  return (names.length > 1 ? names.filter(name => name !== own) : names).join('') || String(track?.id || '');
}

// One search string per artist, shared by Next and the home screen so both hit the same cache entry.
// A label's upload is searched by its title, which usually names the film and the singers.
export const artistQuery = track => {
  const name = (isLabel(track) && titleParts(track).filter(part => !isLabel({ artist: part })).slice(0, 3).join(' ').slice(0, 80)) || displayArtist(track);
  return name ? `${name} songs` : '';
};

// The styles an account can choose from, with the YouTube search behind each. Shared with "Browse by mood".
export const STYLES = [['Romantic', 'romantic songs'], ['Lo-fi', 'lofi songs'], ['Party', 'party songs'], ['Punjabi', 'punjabi songs'], ['Bollywood', 'bollywood songs'], ['Acoustic', 'acoustic unplugged songs'], ['Hip hop', 'hip hop songs'], ['Devotional', 'devotional songs']];
const styleQuery = name => STYLES.find(([style]) => style === name)[1];
const styleCategory = name => name.toLowerCase().replace('-', '');

// How many of the eight "Made for you" songs come from artists new to this account.
export const DISCOVERY = [['familiar', 'Mostly familiar', 0], ['balanced', 'Balanced', 2], ['new', 'More new', 4]];

// The account's own saved choices (auth metadata, like its display name); anything unknown is dropped.
export function tasteFor(user) {
  const saved = user?.user_metadata?.music_taste;
  const chosen = Array.isArray(saved?.styles) ? saved.styles : [];
  return {
    styles: STYLES.map(([name]) => name).filter(name => chosen.includes(name)),
    discovery: DISCOVERY.some(([id]) => id === saved?.discovery) ? saved.discovery : 'balanced',
  };
}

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
// Whole words only: "rap" is not in "trap", nor "live" in "Oliver".
const CATEGORY_PATTERNS = Object.fromEntries(Object.entries(CATEGORY_KEYWORDS).map(([name, words]) =>
  [name, new RegExp(`(^|[^\\p{L}])(${words.map(word => word.trim()).join('|')})(?![\\p{L}])`, 'iu')]));

export function categoriesOf(track) {
  const text = `${String(track?.title || '')} ${String(track?.artist || '')}`;
  return Object.keys(CATEGORY_KEYWORDS).filter(name => CATEGORY_PATTERNS[name].test(text));
}

const SESSION_GAP_MS = 45 * 60 * 1000;
// A play counts half as much for every 30 days that pass, so the profile follows changing habits.
const PLAY_HALF_LIFE_MS = 30 * 864e5;

// Rows that say nothing about taste: Together songs this device never had details for.
export const isPlaceholder = row => !row?.id || !row.title || row.title === 'Shared YouTube song' || artistKey(row) === 'purplewavetogether';

// history: newest first, rows { id, title, artist, playedAt }. favorites: { id, title, artist }.
// ignoreHistoryIds: songs whose plays should not count (starter picks the old Next button cycled through
// on its own); a favourite still counts. taste: what the account chose itself (see tasteFor).
export function buildTasteProfile({ history: allHistory = [], favorites = [], ignoreHistoryIds = [], taste = tasteFor(null) } = {}) {
  const ignored = new Set(ignoreHistoryIds);
  const history = allHistory.filter(row => !isPlaceholder(row) && !ignored.has(row.id));
  const artists = new Map(); // key -> { name, plays, liked, lastPlayed }
  const categories = new Map();
  const related = new Map(); // artist key -> Map(other key -> count)
  const now = history.length ? Math.max(...history.map(r => Date.parse(r.playedAt) || 0)) : 0;
  const touch = (track, field, at = 0) => {
    const key = artistKey(track);
    if (!key) return null;
    const entry = artists.get(key) || { key, name: String(track.artist).replace(TOPIC_SUFFIX, '').trim(), label: isLabel(track), plays: 0, liked: 0, lastPlayed: 0 };
    entry[field] += field === 'plays' ? 0.5 ** ((now - at) / PLAY_HALF_LIFE_MS) : 1;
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
  const score = a => a.plays + a.liked * 4;
  const rankedArtists = [...artists.values()].filter(a => !a.label).map(a => ({ ...a, score: score(a) })).sort((x, y) => y.score - x.score || x.name.localeCompare(y.name));
  return {
    artists: rankedArtists,
    categories: [...categories.entries()].map(([name, count]) => ({ name, score: count })).sort((x, y) => y.score - x.score || x.name.localeCompare(y.name)),
    related,
    recentIds: history.slice(0, 10).map(r => r.id),
    favoriteIds: new Set(favorites.map(f => f.id)),
    ignoredIds: ignored,
    taste,
    isNew: !history.length && !favorites.length,
    isEmpty: !history.length && !favorites.length && !taste.styles.length,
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

// One entry per song, however many uploads of it the list holds.
const uniqueSongs = tracks => { const seen = new Set(); return uniqueTracks(tracks).filter(t => !seen.has(songKey(t)) && seen.add(songKey(t))); };

// Search results with repeat uploads of a song by the same artist or channel set apart, not lost. Songs that
// only share a title ("Hello" by two artists) stay separate.
export function groupUploads(tracks) {
  const seen = new Set();
  const songs = [], others = [];
  uniqueTracks(tracks).forEach(t => {
    const key = `${artistKey(t)}|${songKey(t)}`;
    (seen.has(key) ? others : songs).push(t);
    seen.add(key);
  });
  return { songs, others };
}

// The account's own songs whose title or artist holds every word typed.
export function matchOwnSongs(term, tracks, limit = 5) {
  const plain = text => String(text || '').toLowerCase();
  const words = plain(term).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return uniqueSongs(tracks.filter(t => !isPlaceholder(t) && words.every(word => plain(`${t.title} ${t.artist}`).includes(word)))).slice(0, limit);
}

// Not played recently, and not another upload of the seed or of a recently played song.
const freshFor = (seed, pool, recentIds) => {
  const recent = new Set(recentIds);
  const heard = new Set(pool.filter(t => recent.has(t.id)).concat(seed || []).map(songKey));
  return t => !recent.has(t.id) && !heard.has(songKey(t));
};

// Picks the song to play after `seed` from `pool`. Skips the seed, unavailable videos and anything
// played recently (also as another upload); if that leaves nothing, recently played songs are allowed again (never the seed).
// Shuffle picks at random among the best few instead of always the best.
export function pickNext({ seed, pool, profile, recentIds = [], unavailableIds = [], shuffle = false, random = Math.random }) {
  const blocked = new Set(unavailableIds);
  const usable = uniqueTracks(pool).filter(t => t.id !== seed?.id && !blocked.has(t.id));
  const fresh = usable.filter(freshFor(seed, pool, recentIds));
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
  const isFresh = freshFor(seed, pool, recentIds);
  return pool.filter(t => t.id !== seed?.id && isFresh(t) && scoreCandidate(t, { seed, profile }) >= 3).length >= 2;
}

// Changes the order of equally good songs from day to day, so Home is not the same eight songs for weeks.
const dayRank = (day, id) => { let h = 7; for (const c of `${day}${id}`) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };

// The YouTube searches the home screen needs, at most three, so a refresh stays within quota.
// seed: the last song played, or a liked one. artist / style / generic say what a search was based on.
export function planHomeQueries(profile, seed, day = '') {
  if (!profile || profile.isEmpty) return [];
  const { styles, discovery } = profile.taste;
  if (profile.isNew) return styles.map(style => ({ section: 'made', query: styleQuery(style), style }))
    .sort((a, b) => (day ? dayRank(day, a.query) - dayRank(day, b.query) : 0)).slice(0, 3);
  const queries = [];
  const [top, ...rest] = profile.artists;
  const second = rest[dayRank(day, 'artist') % Math.min(3, rest.length || 1)]; // a different one of the next three each day
  if (top) queries.push({ section: 'made', query: artistQuery({ artist: top.name }) });
  const seedKey = artistKey(seed);
  if (seed && seedKey && seedKey !== top?.key) queries.push({ section: 'because', query: artistQuery(seed) });
  if (second && queries.length < 2) queries.push({ section: 'made', query: artistQuery({ artist: second.name }) });
  if (discovery === 'familiar') return queries;
  const style = styles.length ? styles[dayRank(day, 'style') % styles.length] : null;
  const guess = profile.categories[0]?.name;
  // Worded differently from day to day: the same words bring back the same dozen songs.
  const word = day ? ['new', 'best', 'latest', 'popular'][dayRank(day, 'word') % 4] : 'new';
  if (style) queries.push({ section: 'discover', query: `${word} ${styleQuery(style)}`, style });
  else queries.push({ section: 'discover', query: guess ? `${word} ${guess} songs` : 'new music this week', guess });
  return queries;
}

const joinNames = names => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]);

// Home sections from the profile, the account's own lists and the searched tracks for each section.
// searched.sources: the searches (from planHomeQueries) that answered; the explanations only claim those.
export function buildHomeSections({ profile, history = [], favorites = [], searched = {}, lastPlayed = null, limit = 8, day = '' }) {
  const recentlyPlayed = uniqueTracks(history.filter(row => !isPlaceholder(row))).slice(0, limit);
  if (!profile || profile.isEmpty) return { empty: true, isNew: true, recentlyPlayed, madeForYou: [], madeWhy: '', because: null, artists: [], categories: [], discover: [], discoverWhy: '' };
  const sources = searched.sources || [];
  const known = new Set(profile.artists.map(a => a.key));
  const recent = new Set(profile.recentIds);
  const chosen = profile.taste.styles.map(styleCategory);
  // Recently played songs go last rather than away.
  const rank = (tracks, seed) => uniqueSongs(tracks)
    .map((t, i) => ({ t, i: day ? dayRank(day, t.id) : i, s: scoreCandidate(t, { seed, profile }) + 2 * categoriesOf(t).filter(c => chosen.includes(c)).length - (recent.has(t.id) ? 100 : 0) }))
    .sort((a, b) => b.s - a.s || a.i - b.i).map(x => x.t);
  // One song per artist in turn, at most three each, so no single artist fills a section.
  const spread = tracks => {
    const turns = new Map();
    const placed = tracks.map((t, i) => {
      const key = isLabel(t) ? t.id : artistKey(t) || t.id;
      const turn = turns.get(key) || 0;
      turns.set(key, turn + 1);
      return { t, i, turn: turn < 3 ? turn : 99 };
    });
    return placed.sort((a, b) => a.turn - b.turn || a.i - b.i).map(x => x.t);
  };

  const own = uniqueSongs([...favorites, ...history.filter(row => !isPlaceholder(row) && !profile.ignoredIds.has(row.id))]);
  const ownKeys = new Set([...favorites, ...own.filter(t => recent.has(t.id))].map(songKey));
  const isNewSong = t => !ownKeys.has(songKey(t)) && !recent.has(t.id);
  const topSeed = profile.artists[0] ? { artist: profile.artists[0].name, title: '' } : null;

  // Songs by artists this account has not played. A few join Made for you, but never so many that the
  // discovery row itself runs dry.
  const discoverPool = spread(rank(searched.discover || [], null).filter(t => isNewSong(t) && !known.has(artistKey(t))));
  const wanted = DISCOVERY.find(([id]) => id === profile.taste.discovery)[2];
  const surprises = discoverPool.slice(0, Math.max(0, Math.min(wanted, discoverPool.length - 3)));

  const fresh = spread(rank([...(searched.made || []), ...(searched.because || [])], topSeed).filter(isNewSong));
  const madeForYou = fresh.slice(0, limit - surprises.length);
  surprises.forEach((t, i) => madeForYou.splice(Math.min(madeForYou.length, 2 + i * 2), 0, t));
  const newCount = madeForYou.length;
  // Too little that is new (or no YouTube): the account's own songs, never invented ones.
  if (newCount < 4) madeForYou.push(...rank(own, topSeed).filter(t => !madeForYou.some(m => songKey(m) === songKey(t))).slice(0, 4 - newCount));

  const inMade = new Set(madeForYou.map(songKey));
  let because = null;
  if (lastPlayed) {
    const seedKey = artistKey(lastPlayed);
    const near = new Set([...(isLabel(lastPlayed) ? [] : [seedKey]), ...relatedArtists(profile, seedKey)]);
    const all = rank([...(searched.because || []), ...[...(searched.made || []), ...own].filter(t => near.has(artistKey(t)))], lastPlayed)
      .filter(t => t.id !== lastPlayed.id && songKey(t) !== songKey(lastPlayed));
    const others = all.filter(t => !inMade.has(songKey(t)) && isNewSong(t));
    const tracks = (others.length >= 3 ? others : all).slice(0, limit);
    if (tracks.length) because = { seed: lastPlayed, tracks };
  }

  const names = profile.artists.filter(a => madeForYou.some(t => artistKey(t) === a.key)).slice(0, 2).map(a => a.name);
  const madeStyles = profile.taste.styles.filter(style => sources.some(q => q.section === 'made' && q.style === style));
  const madeWhy = !newCount ? (madeForYou.length ? 'Songs you already play or like, until new ones can be found.' : '')
    : `${names.length ? `Because you play or like ${joinNames(names)}` : madeStyles.length ? `Because you chose ${joinNames(madeStyles)}` : 'Based on songs you play'}${surprises.length ? ', with a few artists new to you' : ''}.`;
  const found = sources.find(q => q.section === 'discover');
  const discoverWhy = !found ? '' : found.style ? `Because you chose ${found.style}.`
    : found.guess ? `A ${found.guess} mix, guessed from the titles of songs you play.` : 'New music on YouTube, not based on your taste.';
  return {
    empty: false,
    isNew: profile.isNew,
    madeForYou,
    madeWhy,
    because,
    artists: profile.artists.slice(0, 6),
    // Chosen styles first, then what the song titles suggest.
    categories: [...chosen.map(name => ({ name })), ...profile.categories.filter(c => !chosen.includes(c.name))].slice(0, 8),
    recentlyPlayed,
    discover: discoverPool.filter(t => !surprises.includes(t)).slice(0, limit),
    discoverWhy,
  };
}

// Up to three mixes from the account's top artists and three from its styles (chosen first, then guessed).
export function planMixes(home, profile) {
  if (home.isNew) return [];
  const names = new Map(home.artists.map(a => [a.key, a.name]));
  const artistMixes = home.artists.slice(0, 3).map(({ key, name }) => {
    const alongside = relatedArtists(profile, key).map(k => names.get(k)).filter(Boolean).slice(0, 2);
    return { id: `mix:artist:${key}`, kind: 'artist', key, title: `${name} mix`, query: artistQuery({ artist: name }),
      why: `Because you play or like ${name}${alongside.length ? `, with ${joinNames(alongside)} from the same listening sessions` : ''}.` };
  });
  const styleMixes = home.categories.slice(0, 3).map(({ name: key }) => {
    const style = STYLES.find(([label]) => styleCategory(label) === key);
    const label = style?.[0] || key[0].toUpperCase() + key.slice(1);
    return { id: `mix:style:${key}`, kind: 'style', key, title: `${label} mix`, query: style?.[1] || `${key} songs`,
      why: profile.taste.styles.includes(label) ? `Because you chose ${label}.` : 'A style guessed from the titles of songs you play.' };
  });
  return [...artistMixes, ...styleMixes];
}

// The songs of a mix: two that are new to the account for each one it already knows; just played ones last.
export function buildMix({ mix, profile, favorites = [], history = [], searched = [], day = '', limit = 20 }) {
  const recent = new Set(profile.recentIds);
  const near = new Set([mix.key, ...relatedArtists(profile, mix.key)]);
  const fits = t => (mix.kind === 'artist' ? !isLabel(t) && near.has(artistKey(t)) : categoriesOf(t).includes(mix.key));
  const order = tracks => tracks.map((t, i) => ({ t, at: (recent.has(t.id) ? 2 ** 33 : 0) + (day ? dayRank(day, t.id) : i) })).sort((a, b) => a.at - b.at).map(x => x.t);
  const own = uniqueSongs([...favorites, ...history.filter(row => !isPlaceholder(row) && !profile.ignoredIds.has(row.id))]);
  const ownKeys = new Set(own.map(songKey));
  const known = order(own.filter(fits));
  const fresh = order(uniqueSongs(searched).filter(t => !ownKeys.has(songKey(t))));
  const tracks = [];
  while (tracks.length < limit && (known.length || fresh.length)) tracks.push(...fresh.splice(0, 2), ...known.splice(0, 1));
  return tracks.slice(0, limit);
}

// A small persistent cache for recommendation searches, so reloads do not spend quota again.
export function createSearchCache({ storage = globalThis.localStorage, key = 'pw-rec-search-cache-v1', ttlMs = 12 * 3600 * 1000, max = 40, now = () => Date.now() } = {}) {
  const read = () => { try { return JSON.parse(storage?.getItem(key)) || {}; } catch { return {}; } };
  return {
    // stale: also an expired answer, for when YouTube cannot give a new one.
    get(query, { stale = false } = {}) {
      const hit = read()[query.toLowerCase()];
      return hit && (stale || hit.at + ttlMs > now()) ? hit.tracks : null;
    },
    set(query, tracks) {
      const all = read();
      all[query.toLowerCase()] = { at: now(), tracks: tracks.slice(0, 12) };
      const entries = Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, max);
      try { storage?.setItem(key, JSON.stringify(Object.fromEntries(entries))); } catch { /* storage full: cache is optional */ }
    },
  };
}
