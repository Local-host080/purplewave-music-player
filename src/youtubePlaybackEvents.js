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

/**
 * What the playback UI shows. `playing` is the desired state (local intent or the Together room's
 * is_playing); `needsUserPlay` means the iframe has not confirmed playback because the browser wants
 * a tap. Until it is confirmed, every control shows Play, so the bar never shows Pause while the dock
 * asks for a tap (#36), and the bar's Play button performs the same start as the dock's button.
 */
export function getPlaybackDisplayState({ playing, needsUserPlay }) {
  const awaitingTap = Boolean(playing && needsUserPlay);
  return {
    showPause: Boolean(playing) && !awaitingTap,
    showTapToStart: awaitingTap,
    toggleAction: awaitingTap ? 'start' : playing ? 'pause' : 'play',
  };
}

// playVideo() is asynchronous; check for a blocked start only after the iframe has had time to report PLAYING.
export const AUTOPLAY_CONFIRM_MS = 1500;
