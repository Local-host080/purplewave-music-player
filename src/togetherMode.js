/**
 * Pure Together Mode transition rules shared by the room sync and its tests.
 * This module deliberately has no Supabase, browser, or React dependencies.
 */
export function classifyRoomPlaybackRow({
  mode,
  incomingSeq,
  lastSeenSeq,
  lastAppliedPlaybackSeq,
  hasPendingLocalPlayback,
}) {
  if (mode !== 'together') return { accept: false, applyPlayback: false };

  const sequence = Number(incomingSeq);
  if (!Number.isFinite(sequence) || sequence < lastSeenSeq) {
    return { accept: false, applyPlayback: false };
  }

  return {
    accept: true,
    applyPlayback: sequence > lastAppliedPlaybackSeq && !hasPendingLocalPlayback,
  };
}

export function isCurrentRoomAcknowledgement(ackSeq, latestObservedSeq) {
  const sequence = Number(ackSeq);
  return Number.isFinite(sequence) && sequence >= latestObservedSeq;
}

export function roomEndedEventKey({ commandId, commandSeq, videoId }) {
  // A room command is the stable identity across duplicate iframe ENDED events.
  return commandId || `${Number(commandSeq ?? 0)}:${videoId || ''}`;
}

export function claimRoomEndedEvent(seen, event) {
  const key = roomEndedEventKey(event);
  if (seen.has(key)) return false;
  seen.add(key);
  return true;
}


/** FIFO room-command executor; invalidation skips commands not yet started. */
export function createRoomCommandQueue() {
  let tail = Promise.resolve();
  let generation = 0;

  return {
    invalidate() {
      generation += 1;
    },
    enqueue({ userId, getContext }, run) {
      const queuedGeneration = generation;
      const result = tail.catch(() => undefined).then(() => {
        const context = getContext();
        if (
          queuedGeneration !== generation ||
          context.mode !== 'together' ||
          context.userId !== userId ||
          !context.ready
        ) return { skipped: true };
        return run();
      });
      tail = result.then(() => undefined, () => undefined);
      return result;
    },
  };
}

// A room lookup that has not answered by then is reported as a timeout instead of "Checking…" forever.
export const ROOM_CHECK_TIMEOUT_MS = 10000;
export const ROOM_CHECK_RETRY_DELAYS_MS = [5000, 15000, 30000];

export const ROOM_STATUS_TEXT = {
  checking: 'Checking Together room...',
  connected: 'Together room connected',
  unprovisioned: 'Together room is not provisioned',
  error: 'Room connection failed. Trying again...',
  timeout: 'Together room check timed out, retrying...',
  unavailable: 'Together room unavailable',
  disconnected: 'Reconnecting to your room...',
  offline: 'You are offline',
  liveUnavailable: 'Together room live updates unavailable',
};

/** Resolve a Supabase room lookup to { kind, row }, converting hangs and thrown errors into results. */
export function checkRoom(request, { timeoutMs = ROOM_CHECK_TIMEOUT_MS, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let timer;
  const timeout = new Promise(resolve => { timer = setTimer(() => resolve({ kind: 'timeout', row: null }), timeoutMs); });
  const lookup = Promise.resolve(request).then(
    ({ data, error } = {}) => error ? { kind: 'error', row: null, message: error.message } : data ? { kind: 'connected', row: data } : { kind: 'unprovisioned', row: null },
    error => ({ kind: 'error', row: null, message: error?.message || String(error) })
  );
  return Promise.race([lookup, timeout]).finally(() => clearTimer(timer));
}

/** Delay before retrying a failed or timed-out check, or null once retries are exhausted. */
export function nextRoomRetryDelay(kind, attempt) {
  if (kind !== 'timeout' && kind !== 'error') return null;
  return ROOM_CHECK_RETRY_DELAYS_MS[attempt] ?? null;
}

// The command types pw_publish_room_command accepts; a row with any other type is not acted on.
export const ROOM_COMMAND_TYPES = ['track', 'play_pause', 'seek', 'playback'];
// A command with no answer by then is given up, and the room state is loaded again.
export const ROOM_COMMAND_TIMEOUT_MS = 10000;
// Realtime does not resend a lost message, so the room row is also read this often while connected.
export const ROOM_POLL_MS = 15000;
// A room channel the server closed is not rejoined by the Realtime client; it is opened again after this.
export const ROOM_REOPEN_MS = 5000;
// How long the other device waits, once the song has ended, for the one that moves the queue on.
export const ROOM_TAKEOVER_MS = 6000;

/**
 * Server time, estimated from answers, so a device clock that is wrong does not shift the song. Each
 * answer places (server - device) between two bounds: the server stamped it after it was asked and before
 * it was received. The bounds of successive answers are intersected; an answer that no longer fits means
 * the device clock was changed, and starts over.
 */
export function createServerClock() {
  let low = -Infinity;
  let high = Infinity;
  return {
    reset() { low = -Infinity; high = Infinity; },
    // precisionMs: how much later than serverMs the real time may be (an HTTP Date has whole seconds).
    observe(serverMs, sentAt, receivedAt, precisionMs = 0) {
      if (!Number.isFinite(serverMs)) return;
      const from = serverMs - receivedAt;
      const to = serverMs + precisionMs - sentAt;
      const fits = from <= high && to >= low;
      low = fits ? Math.max(low, from) : from;
      high = fits ? Math.min(high, to) : to;
    },
    now: () => Date.now() + (Number.isFinite(low) ? (low + high) / 2 : 0),
  };
}
export const serverClock = createServerClock();

/** What a room row says about playback: the song, and where it was at a moment of server time. */
export function readRoomPlayback(row) {
  const at = row?.updated_at ? new Date(row.updated_at).getTime() : NaN;
  return { videoId: row?.current_video_id || null, position: Math.max(0, Number(row?.playback_position) || 0), playing: Boolean(row?.is_playing), at };
}

/** Where the room's song is at the given server time. */
export function roomPositionAt(playback, now) {
  return playback.position + (playback.playing && Number.isFinite(playback.at) ? Math.max(0, (now - playback.at) / 1000) : 0);
}

// A change the partner made longer ago than this is brought up to date without a message.
export const PARTNER_NEWS_MS = 20000;
// The partner is said to have joined only after being away this long, not after a short gap in the connection.
export const PARTNER_AWAY_MS = 10000;
// A song that changes this close to its end simply follows the one before: nobody changed it.
export const SONG_END_S = 5;

// Differences below this are not worth the short gap in the sound that a seek causes.
export const SEEK_TOLERANCE_S = 0.75;
// Drift is corrected only beyond this. Starting a song normally takes 0.5-1.5 s, and a seek 0.3-1 s, so a
// lower limit would seek after ordinary starts and could answer one seek with another.
export const DRIFT_LIMIT_S = 2;
export const DRIFT_FIRST_PAUSE_MS = 10000;

/**
 * Decides when a playing device should seek back to the room position: only when two samples in a row are
 * out, then not again for 10 s, 20 s, 40 s... until the next room command, so a slow connection is not
 * interrupted over and over.
 */
export function createDriftMonitor() {
  let seq = null;
  let strikes = 0;
  let corrections = 0;
  let quietUntil = 0;
  return {
    skip() { strikes = 0; },
    shouldCorrect({ commandSeq, expected, actual, duration, now }) {
      if (commandSeq !== seq) { seq = commandSeq; strikes = 0; corrections = 0; quietUntil = 0; }
      // Past the end of the song there is nothing to seek to: the song is about to change.
      const out = Math.abs(expected - actual) > DRIFT_LIMIT_S && !(duration > 0 && expected >= duration - 1);
      strikes = out ? strikes + 1 : 0;
      if (strikes < 2 || now < quietUntil) return false;
      strikes = 0;
      quietUntil = now + DRIFT_FIRST_PAUSE_MS * 2 ** corrections;
      corrections += 1;
      return true;
    },
  };
}
