// Presents the existing YouTube search provider in the shared provider shape.
// Playback stays on the official iframe.
import { createTrack } from './trackModel.js';

export function fromYouTubeTrack(track) {
  return createTrack({
    provider: 'youtube',
    providerTrackId: track?.id,
    title: track?.title,
    artist: track?.artist,
    artwork: track?.thumbnail,
    durationSec: track?.duration, // today's literal "YouTube" becomes null
    playbackType: 'youtube-iframe',
  });
}

export function createYouTubeAdapter(youtube, { configured }) {
  return {
    id: 'youtube',
    isConfigured: () => configured,
    search: async query => (await youtube.searchTracks(query)).map(fromYouTubeTrack).filter(Boolean),
    resolvePlayback: async track => ({ type: 'youtube-iframe', videoId: track.providerTrackId }),
  };
}
