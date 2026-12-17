// Preview-only test panel for the provider manager and off switch. The "Demo
// source" is a generated tone standing in for a real second provider.
import React, { useEffect, useRef, useState } from 'react';
import { createProviderManager } from './providers/providerManager.js';
import { createProviderSettings } from './providers/providerSettings.js';
import { createTrack } from './providers/trackModel.js';
import { ProviderError } from './providers/providerError.js';

const DEMO_SLOT = 'jiosaavn'; // first in priority, and covered by the off switch

export function makeToneUrl(seconds = 8, rate = 8000) {
  const size = seconds * rate;
  const header = `RIFF${le(36 + size, 4)}WAVEfmt ${le(16, 4)}${le(1, 2)}${le(1, 2)}${le(rate, 4)}${le(rate, 4)}${le(1, 2)}${le(8, 2)}data${le(size, 4)}`;
  let samples = '';
  for (let i = 0; i < size; i += 1) samples += String.fromCharCode(128 + Math.round(24 * Math.sin((2 * Math.PI * 440 * i) / rate)));
  return `data:audio/wav;base64,${btoa(header + samples)}`;
}

function le(value, bytes) {
  return Array.from({ length: bytes }, (_, i) => String.fromCharCode((value >> (8 * i)) & 255)).join('');
}

// Resolves only once the element reports `playing`.
function playAudio(audio, signal) {
  signal.addEventListener('abort', () => audio.pause(), { once: true });
  return new Promise((resolve, reject) => {
    audio.addEventListener('playing', () => resolve(), { once: true });
    Promise.resolve(audio.play()).catch(error => {
      const code = error?.name === 'NotAllowedError' ? 'autoplay_blocked' : 'playback_failed';
      reject(new ProviderError(code, 'The demo tone did not start.', DEMO_SLOT));
    });
  });
}

export default function DemoSources({ track, playing, personal, pauseYouTube, playYouTube, createAudio = () => new Audio(makeToneUrl()) }) {
  const [settings] = useState(() => createProviderSettings());
  const [enabled, setEnabled] = useState(() => settings.externalEnabled());
  const [broken, setBroken] = useState(false);
  const [status, setStatus] = useState('Ready.');
  const brokenRef = useRef(broken);
  brokenRef.current = broken;
  const audioRef = useRef(null);
  const managerRef = useRef(null);
  const runRef = useRef(0);

  function stopTone() {
    if (!audioRef.current) return false;
    audioRef.current.pause();
    audioRef.current = null;
    return true;
  }

  function stopAll(message) {
    runRef.current += 1;
    managerRef.current?.cancel();
    if (stopTone() && message) setStatus(message);
  }

  // Only one engine plays: YouTube starting, leaving Personal mode or closing the panel stops the tone.
  useEffect(() => { if (playing && stopTone()) setStatus('Demo tone stopped: YouTube is playing.'); }, [playing]);
  useEffect(() => { if (!personal) stopAll('Demo stopped.'); }, [personal]);
  useEffect(() => () => stopAll(), []);

  function toggleEnabled() {
    const next = !enabled;
    settings.setExternalEnabled(next);
    setEnabled(next);
    if (!next && stopTone()) setStatus('Switched off. Demo tone stopped.');
  }

  async function runTest() {
    stopAll();
    const run = runRef.current;
    const request = provider => createTrack({
      provider, providerTrackId: track.id, title: track.title, artist: track.artist || 'Unknown',
      durationSec: 200, playbackType: provider === 'youtube' ? 'youtube-iframe' : 'audio-stream',
    });
    managerRef.current = createProviderManager({
      settings,
      providers: [
        {
          id: DEMO_SLOT,
          isConfigured: () => true,
          search: async () => [],
          resolvePlayback: async () => {
            if (brokenRef.current) throw new ProviderError('playback_failed', 'Demo source is broken.', DEMO_SLOT);
            return { type: 'audio-stream' };
          },
        },
        {
          id: 'youtube',
          isConfigured: () => true,
          // Stand-in match: real YouTube matching needs a duration lookup that is not built.
          search: async () => [request('youtube')],
          resolvePlayback: async () => ({ type: 'youtube-iframe' }),
        },
      ],
    });
    pauseYouTube();
    setStatus('Starting…');
    try {
      const result = await managerRef.current.play(request(DEMO_SLOT), {
        startPlayback: async (reference, { signal }) => {
          if (reference.type === 'youtube-iframe') return playYouTube(signal);
          const audio = createAudio();
          audioRef.current = audio;
          audio.addEventListener('ended', () => {
            if (audioRef.current !== audio) return;
            audioRef.current = null;
            setStatus('Demo tone finished.');
          });
          await playAudio(audio, signal);
        },
      });
      if (run === runRef.current) setStatus(result.provider === 'youtube' ? 'Playing from YouTube.' : 'Playing from the demo source.');
    } catch (error) {
      if (run === runRef.current && error.code !== 'cancelled') setStatus(error.message);
    }
  }

  return (
    <div className="pw-demo-sources">
      <div className="pw-setting-row"><div><strong>Extra sources (preview test)</strong><span>Off means only YouTube is used. Remembered on this device.</span></div><button className={`pw-toggle ${enabled ? 'on' : ''}`} role="switch" aria-label="Extra sources" aria-checked={enabled} onClick={toggleEnabled}><span/></button></div>
      <div className="pw-setting-row"><div><strong>Break the demo source</strong><span>Makes it fail so you can hear the fallback to YouTube.</span></div><button className={`pw-toggle ${broken ? 'on' : ''}`} role="switch" aria-label="Break the demo source" aria-checked={broken} onClick={() => setBroken(v => !v)}><span/></button></div>
      <div className="pw-setting-row"><div><strong>Test playback</strong><span role="status">{personal ? status : 'Switch to Personal mode to run this test.'}</span></div><button className="sign-out-button" type="button" disabled={!personal || !track} onClick={runTest}>Play current song</button></div>
    </div>
  );
}
