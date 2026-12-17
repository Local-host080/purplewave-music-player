// Provider-neutral track shape. It deliberately has no field for a stream URL,
// so a saved or shared track can never carry one.

export const PROVIDER_PRIORITY = Object.freeze(['jiosaavn', 'gaana', 'youtube']);
export const DURATION_TOLERANCE_SEC = 3;

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const PLAYBACK_TYPES = new Set(['audio-stream', 'hls', 'youtube-iframe']);
const text = value => (typeof value === 'string' ? value.trim() : '');

export function createTrack(input) {
  const { provider, playbackType } = input || {};
  const providerTrackId = text(input?.providerTrackId);
  const title = text(input?.title);
  if (!PROVIDER_PRIORITY.includes(provider) || !providerTrackId || !title || !PLAYBACK_TYPES.has(playbackType)) return null;
  const durationSec = Number(input.durationSec);
  return {
    id: `${provider}:${providerTrackId}`,
    provider,
    providerTrackId,
    title,
    artist: text(input.artist),
    album: text(input.album),
    artwork: text(input.artwork),
    durationSec: Number.isFinite(durationSec) && durationSec > 0 ? durationSec : null,
    playbackType,
    available: input.available !== false,
  };
}

// Accepts "provider:id", or a bare YouTube video ID as saved by the current app.
export function parseTrackId(value) {
  const id = text(value);
  const split = id.indexOf(':');
  if (split === -1) return YOUTUBE_ID.test(id) ? { provider: 'youtube', providerTrackId: id } : null;
  const provider = id.slice(0, split);
  const providerTrackId = id.slice(split + 1);
  return PROVIDER_PRIORITY.includes(provider) && providerTrackId ? { provider, providerTrackId } : null;
}

// Only bracketed text known to be noise is dropped. Anything else, such as
// "(Remix)" or "(Live)", stays in the title so different recordings stay apart.
const NOISE = /^\s*((feat\.?|ft\.?|featuring|from)\b.*|(official\s+)?(music\s+)?(video|audio|lyrics?|lyric video)|full\s+(song|video|audio))\s*$/i;

function words(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '') // Latin accents only; Indic vowel signs stay
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
}

export function normalizeTitle(title) {
  const cleaned = String(title || '')
    .replace(/[([{]([^)\]}]*)[)\]}]/g, (match, inner) => (NOISE.test(inner) ? ' ' : match))
    .replace(/\s(feat\.?|ft\.?|featuring)\s.*$/i, ' ');
  return words(cleaned);
}

function artistNames(artist) {
  return String(artist || '')
    .replace(/\s+-\s+topic$/i, '')
    .split(/[,&/;|]|\s(?:feat\.?|ft\.?|featuring|x)\s/i)
    .map(words)
    .filter(Boolean);
}

export function isSameRecording(a, b) {
  const title = normalizeTitle(a?.title);
  if (!title || title !== normalizeTitle(b?.title)) return false;
  const others = new Set(artistNames(b.artist));
  if (!artistNames(a.artist).some(name => others.has(name))) return false;
  // An unknown duration is never a match.
  return a.durationSec > 0 && b.durationSec > 0 && Math.abs(a.durationSec - b.durationSec) <= DURATION_TOLERANCE_SEC;
}

// Keeps one copy of each recording, from the highest-priority provider.
export function dedupeTracks(tracks) {
  const ranked = [...tracks].sort((a, b) => PROVIDER_PRIORITY.indexOf(a.provider) - PROVIDER_PRIORITY.indexOf(b.provider));
  const kept = [];
  for (const track of ranked) {
    if (!kept.some(other => other.id === track.id || isSameRecording(other, track))) kept.push(track);
  }
  return kept;
}
