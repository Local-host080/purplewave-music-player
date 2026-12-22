import { describe, expect, it } from 'vitest';
import { artistKey, artistQuery, buildTasteProfile, buildHomeSections, categoriesOf, createSearchCache, hasRelatedCandidates, pickNext, planHomeQueries, relatedArtists, isLabel, songKey, tasteFor, groupUploads, matchOwnSongs, planMixes, buildMix } from './recommendations.js';

const at = minutesAgo => new Date(Date.UTC(2026, 11, 18, 12, 0) - minutesAgo * 60000).toISOString();
const t = (id, title, artist, extra = {}) => ({ id: id.padEnd(11, 'x'), title, artist, ...extra });

const arijit = [t('a1', 'Tum Hi Ho', 'Arijit Singh'), t('a2', 'Channa Mereya', 'Arijit Singh'), t('a3', 'Kesariya', 'Arijit Singh - Topic')];
const weeknd = [t('w1', 'Blinding Lights', 'The Weeknd'), t('w2', 'Save Your Tears', 'TheWeekndVEVO')];
const history = (tracks, start = 0) => tracks.map((x, i) => ({ ...x, playedAt: at(start + i * 4) }));

describe('taste profile', () => {
  it('user A and user B get profiles from their own history only', () => {
    const a = buildTasteProfile({ history: history(arijit) });
    const b = buildTasteProfile({ history: history(weeknd) });
    expect(a.artists[0].key).toBe('arijitsingh');
    expect(b.artists[0].key).toBe('theweeknd');
    expect(planHomeQueries(a, arijit[0]).map(q => q.query)).not.toEqual(planHomeQueries(b, weeknd[0]).map(q => q.query));
  });

  it('empty history and favourites give an empty profile and no searches', () => {
    const p = buildTasteProfile({});
    expect(p.isEmpty).toBe(true);
    expect(planHomeQueries(p, null)).toEqual([]);
    expect(buildHomeSections({ profile: p }).empty).toBe(true);
  });

  it('favourite artists outrank artists that were only played', () => {
    const p = buildTasteProfile({ history: history([...weeknd, weeknd[0]]), favorites: [arijit[0]] });
    expect(p.artists[0].key).toBe('arijitsingh');
  });

  it('listening frequency ranks artists, and new listening changes the ranking', () => {
    const before = buildTasteProfile({ history: history([arijit[0], arijit[1], weeknd[0]]) });
    expect(before.artists[0].key).toBe('arijitsingh');
    const after = buildTasteProfile({ history: history([weeknd[0], weeknd[1], weeknd[0], ...arijit.slice(0, 2), weeknd[0]]) });
    expect(after.artists[0].key).toBe('theweeknd');
  });

  it('artists played in the same session become related; a long gap does not relate them', () => {
    const rows = [{ ...arijit[0], playedAt: at(0) }, { ...weeknd[0], playedAt: at(3) }, { ...t('z1', 'Song', 'Far Away'), playedAt: at(600) }];
    const p = buildTasteProfile({ history: rows });
    expect(relatedArtists(p, 'arijitsingh')).toEqual(['theweeknd']);
    expect(relatedArtists(p, 'faraway')).toEqual([]);
  });

  it('artist names drop YouTube channel decorations', () => {
    expect(artistKey({ artist: 'Arijit Singh - Topic' })).toBe('arijitsingh');
    expect(artistKey({ artist: 'TheWeekndVEVO' })).toBe('theweeknd');
    expect(artistQuery({ artist: 'Arijit Singh - Topic' })).toBe('Arijit Singh songs');
    expect(categoriesOf({ title: 'Love Me Like You Do (Lofi Remix)' })).toEqual(['romantic', 'remix', 'lofi']);
  });
});

describe('pickNext', () => {
  const profile = buildTasteProfile({ history: history(arijit.slice(0, 1)) });

  it('prefers the same artist as the current song', () => {
    const next = pickNext({ seed: arijit[0], pool: [weeknd[0], arijit[1]], profile });
    expect(next.id).toBe(arijit[1].id);
  });

  it('never picks the current song, an unavailable song or a duplicate', () => {
    const next = pickNext({ seed: arijit[0], pool: [arijit[0], arijit[1], arijit[1], arijit[2]], profile, unavailableIds: [arijit[1].id] });
    expect(next.id).toBe(arijit[2].id);
  });

  it('avoids recently played songs until nothing else is left', () => {
    expect(pickNext({ seed: arijit[0], pool: [arijit[1], weeknd[0]], profile, recentIds: [arijit[1].id] }).id).toBe(weeknd[0].id);
    expect(pickNext({ seed: arijit[0], pool: [arijit[1]], profile, recentIds: [arijit[1].id] }).id).toBe(arijit[1].id);
  });

  it('returns null when there is nothing to play', () => {
    expect(pickNext({ seed: arijit[0], pool: [arijit[0]], profile })).toBeNull();
    expect(pickNext({ seed: arijit[0], pool: [], profile })).toBeNull();
  });

  it('shuffle picks a valid song from the best candidates', () => {
    const pool = [...arijit, ...weeknd];
    for (const r of [0, 0.3, 0.6, 0.99]) {
      const next = pickNext({ seed: arijit[0], pool, profile, shuffle: true, random: () => r });
      expect(pool.map(x => x.id)).toContain(next.id);
      expect(next.id).not.toBe(arijit[0].id);
    }
  });

  it('knows when related songs are already at hand, so no search is needed', () => {
    expect(hasRelatedCandidates({ seed: arijit[0], pool: arijit, profile })).toBe(true);
    expect(hasRelatedCandidates({ seed: arijit[0], pool: weeknd, profile })).toBe(false);
  });
});

describe('home sections', () => {
  it('builds Made for you, Because you listened, artists, categories, recently played and discovery', () => {
    const rows = history([arijit[0], t('r1', 'Romantic Love Song', 'Arijit Singh')]);
    const profile = buildTasteProfile({ history: rows });
    const discoverPool = [t('d1', 'New Thing', 'Fresh Artist'), t('d2', 'Old Fav', 'Arijit Singh')];
    const home = buildHomeSections({ profile, history: rows, searched: { made: arijit, discover: discoverPool }, lastPlayed: rows[0] });
    expect(home.empty).toBe(false);
    expect(home.madeForYou.map(x => x.id).slice(0, 2)).toEqual([arijit[1].id, arijit[2].id]); // recently played go last
    expect(home.because.seed.id).toBe(arijit[0].id);
    expect(home.artists[0].name).toBe('Arijit Singh');
    expect(home.categories[0].name).toBe('romantic');
    expect(home.recentlyPlayed.map(x => x.id)).toEqual(rows.map(x => x.id));
    expect(home.discover.map(x => x.id)).toEqual([discoverPool[0].id]); // only artists new to this account
  });
});

describe('home sections without YouTube results', () => {
  it('Made for you still shows the account\'s own songs when every one was played recently', () => {
    const rows = history([arijit[0], arijit[1]]);
    const profile = buildTasteProfile({ history: rows });
    const home = buildHomeSections({ profile, history: rows, searched: {}, lastPlayed: rows[0] });
    expect(home.madeForYou.map(x => x.id).sort()).toEqual([arijit[0].id, arijit[1].id].sort());
  });
});

describe('search cache', () => {
  it('serves cached searches until they expire', () => {
    const store = new Map();
    const storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
    let now = 0;
    const cache = createSearchCache({ storage, ttlMs: 1000, now: () => now });
    cache.set('Arijit Singh songs', arijit);
    expect(cache.get('arijit singh songs')).toHaveLength(3);
    now = 1001;
    expect(cache.get('arijit singh songs')).toBeNull();
  });
});

describe('recommendation quality', () => {
  const many = (prefix, artist, n = 6) => Array.from({ length: n }, (_, i) => t(`${prefix}${i}`, `${artist} tune ${i}`, artist));
  const build = (rows, searched, extra = {}) => {
    const profile = buildTasteProfile({ history: rows, favorites: extra.favorites, taste: extra.taste });
    return buildHomeSections({ profile, history: rows, searched, lastPlayed: rows[0] || null, ...extra });
  };

  it('never treats a record label as an artist, and searches its songs by title', () => {
    const ishq = t('l1', 'ISHQ MUBARAK Full Video Song || Tum Bin 2 || Arijit Singh | T-Series', 'T-Series');
    expect([ishq, { artist: 'Saregama Music' }, { artist: 'Sony Music India' }, { artist: 'YRF' }].every(isLabel)).toBe(true);
    expect([{ artist: 'Coldplay' }, { artist: 'Arijit Singh - Topic' }, {}].some(isLabel)).toBe(false);
    expect(artistQuery(ishq)).toBe('ISHQ MUBARAK Tum Bin 2 Arijit Singh songs');
    expect(buildTasteProfile({ history: history([ishq, ishq, arijit[0]]) }).artists.map(a => a.name)).toEqual(['Arijit Singh']);
  });

  it('knows the same song from another upload, but keeps different songs apart', () => {
    expect(songKey({ title: 'Coldplay - Yellow (Official Video)', artist: 'Coldplay' })).toBe(songKey({ title: 'Yellow', artist: 'Coldplay - Topic' }));
    expect(songKey({ title: 'Tum Hi Ho | Aashiqui 2', artist: 'T-Series' })).toBe(songKey({ title: 'Tum Hi Ho', artist: 'Arijit Singh' }));
    expect(songKey({ title: '\u0926\u093f\u0932', artist: 'x' })).not.toBe(songKey({ title: '\u0926\u0932', artist: 'x' }));
    const home = build(history([arijit[2]]), { made: [t('u1', 'Tum Hi Ho', 'Arijit Singh'), t('u2', 'Tum Hi Ho (Official Video)', 'Arijit Singh'), ...many('ar', 'Arijit Singh')] });
    expect(home.madeForYou.filter(x => x.title.startsWith('Tum Hi Ho'))).toHaveLength(1);
  });

  it('never recommends a liked or just played song, even as another upload', () => {
    const home = build(history([arijit[0]]), { made: [t('u1', 'Tum Hi Ho (Lyrical)', 'Arijit Singh'), t('u2', 'Channa Mereya', 'Arijit Singh'), ...many('ar', 'Arijit Singh')] }, { favorites: [arijit[1]] });
    expect(home.madeForYou.map(x => x.title).filter(x => /Tum Hi Ho|Channa/.test(x))).toEqual([]);
  });

  it('mixes artists: at most three songs by one while others are available', () => {
    const rows = history([arijit[0], arijit[0], weeknd[0]]);
    const made = build(rows, { made: [...many('ar', 'Arijit Singh'), ...many('wk', 'The Weeknd'), ...many('ad', 'Adele')] }).madeForYou;
    expect(made).toHaveLength(8);
    for (const artist of ['Arijit Singh', 'The Weeknd', 'Adele']) expect(made.filter(x => x.artist === artist).length).toBeLessThanOrEqual(3);
  });

  it('changes the picks from day to day, but not within a day', () => {
    const rows = history([arijit[0]]);
    const ids = day => build(rows, { made: many('ar', 'Arijit Singh', 12) }, { day }).madeForYou.map(x => x.id);
    expect(ids('Mon')).toEqual(ids('Mon'));
    expect(ids('Mon')).not.toEqual(ids('Tue'));
  });

  it('follows changing habits: old plays fade', () => {
    const rows = [...history([weeknd[0], weeknd[1]]), ...history([arijit[0], arijit[1], arijit[2], arijit[0]], 90 * 24 * 60)];
    expect(buildTasteProfile({ history: rows }).artists[0].key).toBe('theweeknd');
  });

  it('copes with missing metadata and invents nothing', () => {
    const rows = [{ id: 'nometa00001', title: 'Mystery', artist: '', playedAt: at(0) }, { id: 'nometa00002', title: '', artist: '', playedAt: at(1) }, { id: 'nometa00003', title: 'No date', artist: undefined, playedAt: undefined }];
    const home = build(rows, { made: [{ id: 'x' }, null, undefined] });
    expect(home.artists).toEqual([]);
    expect(home.recentlyPlayed.map(x => x.title)).toEqual(['Mystery', 'No date']);
    expect(planHomeQueries(buildTasteProfile({ history: rows }), rows[0]).map(q => q.query)).toEqual(['new music this week']);
  });

  it('keeps to three searches, and asks for no new artists when the account wants familiar music', () => {
    const rows = history([arijit[0], weeknd[0], t('z1', 'Hello', 'Adele')]);
    for (const discovery of ['familiar', 'balanced', 'new']) {
      const profile = buildTasteProfile({ history: rows, taste: { styles: ['Party'], discovery } });
      const plan = planHomeQueries(profile, rows[2]);
      expect(plan.length).toBeLessThanOrEqual(3);
      expect(plan.some(q => q.section === 'discover')).toBe(discovery !== 'familiar');
    }
  });

  it('whole words decide the category', () => {
    expect(categoriesOf({ title: 'Trap Dilemma', artist: 'Oliver' })).toEqual([]);
    expect(categoriesOf({ title: 'Dil Se (Live)' })).toEqual(['romantic', 'live']);
  });

  it('reads only known choices from the account', () => {
    expect(tasteFor(null)).toEqual({ styles: [], discovery: 'balanced' });
    expect(tasteFor({ user_metadata: { music_taste: { styles: ['Party', 'nonsense', 3], discovery: 'x' } } })).toEqual({ styles: ['Party'], discovery: 'balanced' });
    expect(tasteFor({ user_metadata: { music_taste: { styles: 'Party' } } }).styles).toEqual([]);
  });
});

describe('discovery', () => {
  const many = (prefix, artist, n = 6) => Array.from({ length: n }, (_, i) => t(`${prefix}${i}`, `${artist} tune ${i}`, artist));

  it('Next does not play another upload of the song that just ended, or of one just heard', () => {
    const yellow = t('y1', 'Coldplay - Yellow (Official Video)', 'Coldplay'), again = t('y2', 'Yellow (Lyrics)', 'Coldplay'), clocks = t('c1', 'Clocks', 'Coldplay');
    const profile = buildTasteProfile({ history: history([yellow]) });
    expect(pickNext({ seed: yellow, pool: [again, clocks], profile }).id).toBe(clocks.id);
    expect(pickNext({ seed: clocks, pool: [yellow, again, arijit[0]], profile, recentIds: [yellow.id] }).id).toBe(arijit[0].id);
    expect(pickNext({ seed: yellow, pool: [again], profile }).id).toBe(again.id); // better than silence
  });

  it('search results keep same-titled songs by different artists apart', () => {
    const adele = t('h1', 'Hello', 'Adele'), lionel = t('h2', 'Hello', 'Lionel Richie'), lyrics = t('h3', 'Hello (Lyrics)', 'Adele - Topic');
    expect(groupUploads([adele, lionel, lyrics, adele])).toEqual({ songs: [adele, lionel], others: [lyrics] });
  });

  it('own songs match on every word, in any order, and never on a placeholder', () => {
    expect(matchOwnSongs('arijit kesariya', arijit).map(x => x.title)).toEqual(['Kesariya']);
    expect(matchOwnSongs('  ', arijit)).toEqual([]);
    expect(matchOwnSongs('shared', [t('s1', 'Shared YouTube song', 'PurpleWave Together')])).toEqual([]);
  });

  it('discovery searches and the second artist vary over a week, always within three searches', () => {
    const rows = history([arijit[0], arijit[0], arijit[0], weeknd[0], t('a', 'Hello', 'Adele'), t('d', 'Halo', 'Beyonce')]);
    const profile = buildTasteProfile({ history: rows });
    const week = Array.from({ length: 7 }, (_, i) => planHomeQueries(profile, rows[0], new Date(2026, 11, 20 + i).toDateString()));
    expect(week.every(plan => plan.length === 3)).toBe(true);
    expect(new Set(week.map(plan => plan[1].query)).size).toBeGreaterThan(1);
    const styled = buildTasteProfile({ history: rows, taste: { styles: ['Party'], discovery: 'balanced' } });
    expect(new Set(Array.from({ length: 7 }, (_, i) => planHomeQueries(styled, rows[0], new Date(2026, 11, 20 + i).toDateString())[2].query)).size).toBeGreaterThan(1);
  });

  it('mixes come from top artists and styles, and say which styles are guesses', () => {
    const rows = history([arijit[0], weeknd[0], t('l1', 'Lofi evening', 'Adele')]);
    const profile = buildTasteProfile({ history: rows, taste: { styles: ['Party'], discovery: 'balanced' } });
    const mixes = planMixes(buildHomeSections({ profile, history: rows, lastPlayed: rows[0] }), profile);
    expect(mixes).toHaveLength(5);
    expect(mixes.find(m => m.title === 'Party mix').why).toBe('Because you chose Party.');
    expect(mixes.find(m => m.title === 'Lo-fi mix').why).toContain('guessed');
    expect(mixes.find(m => m.title === 'Arijit Singh mix').why).toContain('The Weeknd from the same listening sessions');
  });

  it('a mix has no repeats, mostly new songs, and puts just played ones last among the known', () => {
    const rows = history([arijit[0]]);
    const profile = buildTasteProfile({ history: rows, favorites: [arijit[1], weeknd[0]] });
    const mix = { kind: 'artist', key: 'arijitsingh' };
    const tracks = buildMix({ mix, profile, history: rows, favorites: [arijit[1], weeknd[0]], searched: [t('u1', 'Tum Hi Ho (Official Video)', 'Arijit Singh'), ...many('ar', 'Arijit Singh', 12)] });
    expect(new Set(tracks.map(songKey)).size).toBe(tracks.length);
    expect(tracks.map(x => x.id)).not.toContain(weeknd[0].id);
    expect(tracks.findIndex(x => x.id === arijit[1].id)).toBeLessThan(tracks.findIndex(x => x.id === arijit[0].id));
    expect(tracks).toHaveLength(14);
  });
});
