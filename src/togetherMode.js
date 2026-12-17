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
  error: 'Room connection failed',
  timeout: 'Together room check timed out, retrying...',
  unavailable: 'Together room unavailable',
  disconnected: 'Together room disconnected',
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
