// Detecting a different video playing in the YouTube iframe (Phase D.3).
//
// YouTube's IFrame API does not say who started a video: an unexpected video may be one the user picked
// inside the player or one the player started itself. So nothing here adopts a video. A different video
// that is steadily playing is reported as 'confirm', and only the user's explicit confirmation may make
// it the app's song. Everything else is 'none'. All functions are pure: callers pass in the time.
import { AUTOPLAY_CONFIRM_MS } from './youtubePlaybackEvents.js';

// An app-requested load is expected to be playing within this time; after it, a failed or overridden
// load no longer blocks detection.
export const PENDING_LOAD_TIMEOUT_MS = 2 * AUTOPLAY_CONFIRM_MS;

// YouTube video IDs are 11 characters of [A-Za-z0-9_-]. This is how IDs look in practice; it is not
// a documented guarantee, so anything else is treated as no reading at all.
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
export const isValidVideoId = id => typeof id === 'string' && VIDEO_ID.test(id);

// getVideoUrl() is documented, but its URL format is not. Accept only the familiar watch and short-link
// forms; anything else (missing, unparseable, other hosts) is "no reading", never evidence.
export function parseYoutubeUrlVideoId(url) {
  if (typeof url !== 'string' || !url) return null;
  let parsed;
  try { parsed = new URL(url); } catch { return null; }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  const host = parsed.hostname.toLowerCase();
  let id = null;
  if (host === 'youtu.be') id = parsed.pathname.slice(1);
  else if (/(^|\.)youtube(-nocookie)?\.com$/.test(host) && parsed.pathname === '/watch') id = parsed.searchParams.get('v');
  return isValidVideoId(id) ? id : null;
}

// Combines the getVideoData() ID and the getVideoUrl() ID. Readings that are present must agree;
// at least one valid reading is required. A present but malformed data ID is treated as inconsistent.
export function readSampleVideoId({ dataVideoId, videoUrl } = {}) {
  const fromData = dataVideoId == null || dataVideoId === '' ? null : dataVideoId;
  if (fromData !== null && !isValidVideoId(fromData)) return { videoId: null, reason: 'invalid-video-id' };
  const fromUrl = parseYoutubeUrlVideoId(videoUrl);
  if (fromData && fromUrl && fromData !== fromUrl) return { videoId: null, reason: 'video-id-mismatch' };
  const videoId = fromData || fromUrl;
  return videoId ? { videoId, reason: null } : { videoId: null, reason: 'missing-video-id' };
}

// The app records every load it asks the player for. `at` is the caller's clock (ms).
export function beginPendingLoad(videoId, at) {
  return isValidVideoId(videoId) && Number.isFinite(at) ? { videoId, startedAt: at } : null;
}

// A load stays pending until its video is seen playing or the timeout passes. Without a usable time
// it stays pending (fail closed) until a later call supplies one.
export function isLoadPending(pending, now, timeoutMs = PENDING_LOAD_TIMEOUT_MS) {
  if (!pending) return false;
  if (!Number.isFinite(now) || !Number.isFinite(pending.startedAt)) return true;
  // A clock that reads earlier than the load counts as pending too; it ends once the clock passes the timeout.
  return now - pending.startedAt < timeoutMs;
}

// Clears the pending load once the requested video is playing or the load has timed out.
export function settlePendingLoad(pending, sample, { playingState, timeoutMs = PENDING_LOAD_TIMEOUT_MS } = {}) {
  if (!pending) return null;
  if (!isLoadPending(pending, sample?.at, timeoutMs)) return null;
  const playing = (playingState?.PLAYING ?? 1);
  const { videoId } = readSampleVideoId(sample);
  return sample?.state === playing && videoId === pending.videoId ? null : pending;
}

const none = (reason) => ({ result: 'none', candidate: null, reason });

/**
 * Classifies one sample of the player, taken by the caller on its existing clock tick.
 * `previous` is the `candidate` returned for the previous sample (or null).
 * sample: { at, state, dataVideoId, videoUrl, currentTime }
 * context: { youtubeAllowed, activeVideoId, pendingLoad, playingState, timeoutMs, maxSampleGapMs }
 * maxSampleGapMs (optional): samples further apart than this are not consecutive (a suspended or
 * throttled tab), so detection starts again from this sample.
 * Returns { result: 'none' | 'confirm', candidate, reason }. Never 'adopt'.
 */
export function classifyPlayerSample(previous, sample, context = {}) {
  const { youtubeAllowed, activeVideoId, pendingLoad, playingState, timeoutMs = PENDING_LOAD_TIMEOUT_MS, maxSampleGapMs = Infinity } = context;
  if (youtubeAllowed !== true) return none('youtube-not-allowed');
  if (!sample || !Number.isFinite(sample.at) || !Number.isFinite(sample.currentTime)) return none('invalid-sample');
  if (sample.state !== (playingState?.PLAYING ?? 1)) return none('not-playing');
  if (!isValidVideoId(activeVideoId)) return none('no-active-video');
  const { videoId, reason } = readSampleVideoId(sample);
  if (!videoId) return none(reason);
  if (videoId === activeVideoId) return none('same-video');
  if (isLoadPending(pendingLoad, sample.at, timeoutMs)) return none('load-pending');

  const candidate = { videoId, at: sample.at, currentTime: sample.currentTime };
  const steady = previous
    && previous.videoId === videoId
    && Number.isFinite(previous.at) && sample.at > previous.at
    && sample.at - previous.at <= maxSampleGapMs
    && Number.isFinite(previous.currentTime) && sample.currentTime > previous.currentTime;
  if (!steady) {
    const gap = previous?.videoId === videoId && Number.isFinite(previous.at) && sample.at - previous.at > maxSampleGapMs;
    return { result: 'none', candidate, reason: gap ? 'sample-gap' : previous?.videoId === videoId ? 'time-not-advancing' : 'first-sample' };
  }
  return { result: 'confirm', candidate, reason: 'steady-different-video' };
}

// Load tracking (Phase D.3, phase 2). `tracker` is a ref-like object ({ current }) holding the pending load.
// Any load counts: one with an ID that is not a valid YouTube ID still blocks detection until the timeout.
export function recordPendingLoad(tracker, videoId, now) {
  tracker.current = beginPendingLoad(videoId, now) || { videoId: null, startedAt: now };
  return tracker.current;
}

// Records an app-requested load, then calls the player's loadVideoById or cueVideoById in the same call,
// with the same argument object as before. Nothing here waits, so a tap's user activation reaches the
// player unchanged. A player without the method is left alone and nothing is recorded, as before.
export function requestTrackedPlayerVideo(tracker, player, method, videoId, startSeconds, now) {
  const name = method === 'load' ? 'loadVideoById' : method === 'cue' ? 'cueVideoById' : null;
  const call = name ? player?.[name] : undefined;
  if (typeof call !== 'function') return false;
  recordPendingLoad(tracker, videoId, now);
  call.call(player, { videoId, startSeconds });
  return true;
}
