export function resolveYoutubePlaybackEvent({ state, playingState, activeVideoId, eventVideoId, playbackIntent }) {
  const hasVideoIdentity = Boolean(activeVideoId && eventVideoId);
  if (hasVideoIdentity && eventVideoId !== activeVideoId) return 'ignore';

  if (state === playingState.PLAYING) return 'playing';
  if (state === playingState.PAUSED) {
    // YouTube can dispatch a delayed PAUSED event for the outgoing video after
    // loadVideoById has already started the next one. Respect the latest command.
    return playbackIntent ? 'ignore' : 'paused';
  }
  if (state === playingState.ENDED) {
    // An ended event is meaningful only for the currently requested video and
    // while playback is still intended. Never let an old end event stop a new track.
    return activeVideoId && eventVideoId === activeVideoId && playbackIntent ? 'ended' : 'ignore';
  }
  return 'ignore';
}
