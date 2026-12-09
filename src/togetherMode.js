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
