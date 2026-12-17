// Placeholder until Phase 3. Reports itself unconfigured, so it is never called.
import { ProviderError } from './providerError.js';

export function createJioSaavnProvider() {
  const notReady = async () => { throw new ProviderError('not_configured', 'JioSaavn is not available yet.', 'jiosaavn'); };
  return { id: 'jiosaavn', isConfigured: () => false, search: notReady, resolvePlayback: notReady };
}
