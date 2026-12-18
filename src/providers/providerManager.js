// Plays a track by trying providers in PROVIDER_PRIORITY order, once each.
//
// A provider is { id, isConfigured(), search(query, {signal}), resolvePlayback(track, {signal}) }.
// startPlayback(reference, {signal}) must resolve only after playback is
// confirmed (audio `playing` or YouTube PLAYING) and release on abort.

import { ProviderError } from './providerError.js';
import { PROVIDER_PRIORITY, isSameRecording } from './trackModel.js';

export { PROVIDER_PRIORITY };

const OUTAGE_CODES = new Set(['unavailable', 'timeout', 'quota_exceeded']);

export function createProviderManager({ providers, settings, now = () => Date.now(), timeoutMs = 8000, cooldownMs = 30000 }) {
  const byId = new Map(providers.map(p => [p.id, p]));
  const coolingUntil = new Map();
  let current = null;

  const isUsable = id => Boolean(byId.get(id)?.isConfigured()) && settings.isEnabled(id);
  const activeProviderIds = () => PROVIDER_PRIORITY.filter(isUsable);

  async function step(run, attempt) {
    if (attempt.signal.aborted) throw new ProviderError('cancelled', 'Playback request was replaced.');
    let timer, onAbort;
    try {
      return await Promise.race([
        (async () => run(attempt.signal))(),
        new Promise((_, reject) => {
          onAbort = () => reject(new ProviderError('cancelled', 'Playback request was replaced.'));
          attempt.signal.addEventListener('abort', onAbort);
          timer = setTimeout(() => {
            reject(new ProviderError('timeout', 'The provider took too long to respond.'));
            attempt.abort();
          }, timeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      attempt.signal.removeEventListener('abort', onAbort);
    }
  }

  // A provider that resolves with nothing playable has failed; it must not be reported as playing.
  async function resolveReference(provider, candidate, attempt) {
    const reference = await step(signal => provider.resolvePlayback(candidate, { signal }), attempt);
    if (!reference || typeof reference !== 'object') throw new ProviderError('invalid_response', 'The provider returned nothing playable.', provider.id);
    return reference;
  }

  async function tryProvider(provider, track, startPlayback, attempt) {
    const checkEnabled = () => {
      if (!settings.isEnabled(provider.id)) throw new ProviderError('disabled', 'Provider was switched off.', provider.id);
    };
    let candidate, reference;
    try {
      candidate = track;
      if (provider.id !== track.provider) {
        const results = await step(signal => provider.search(`${track.title} ${track.artist}`.trim(), { signal }), attempt);
        candidate = results.find(result => result.available && isSameRecording(track, result));
        if (!candidate) throw new ProviderError('no_match', 'No matching recording.', provider.id);
      }
      checkEnabled();
      reference = await resolveReference(provider, candidate, attempt);
    } catch (error) {
      // Only an outage cools a provider down; YouTube is the last resort and never is.
      if (OUTAGE_CODES.has(error.code) && provider.id !== 'youtube') coolingUntil.set(provider.id, now() + cooldownMs);
      throw error;
    }
    checkEnabled();
    try {
      await step(signal => startPlayback(reference, { signal }), attempt);
    } catch (error) {
      if (error.code !== 'stream_expired') throw error;
      checkEnabled();
      reference = await resolveReference(provider, candidate, attempt);
      await step(signal => startPlayback(reference, { signal }), attempt);
    }
    checkEnabled();
    return { provider: provider.id, track: candidate };
  }

  // Resolves to { provider, track } once playback is confirmed. Pass
  // onlyProvider for a manual choice, and retry after a manual Retry tap.
  async function play(track, { startPlayback, onlyProvider, retry = false }) {
    current?.abort();
    const request = new AbortController();
    current = request;
    if (retry) coolingUntil.clear();
    const failures = [];

    for (const id of onlyProvider ? [onlyProvider] : PROVIDER_PRIORITY) {
      if (request.signal.aborted) break;
      if (!isUsable(id) || (coolingUntil.get(id) || 0) > now()) continue;
      const attempt = new AbortController();
      const cancel = () => attempt.abort();
      request.signal.addEventListener('abort', cancel);
      try {
        return await tryProvider(byId.get(id), track, startPlayback, attempt);
      } catch (error) {
        attempt.abort();
        // The browser blocking autoplay would block every provider the same way.
        if (error.code === 'autoplay_blocked') throw error;
        failures.push({ provider: id, code: error.code || 'playback_failed' });
      } finally {
        request.signal.removeEventListener('abort', cancel);
      }
    }

    if (request.signal.aborted) throw new ProviderError('cancelled', 'Playback request was replaced.');
    const error = new ProviderError('all_failed', 'Could not play this song. Tap Retry.');
    error.failures = failures;
    throw error;
  }

  const cancel = () => current?.abort();

  return { play, cancel, activeProviderIds };
}
