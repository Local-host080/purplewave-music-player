import { describe, expect, it } from 'vitest';
import { artistKey, artistQuery, buildTasteProfile, buildHomeSections, categoriesOf, createSearchCache, hasRelatedCandidates, pickNext, planHomeQueries, relatedArtists } from './recommendations.js';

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
