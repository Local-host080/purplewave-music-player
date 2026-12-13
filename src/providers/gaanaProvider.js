// Placeholder until Phase 4. Reports itself unconfigured, so it is never called.
import { ProviderError } from './providerError.js';

export function createGaanaProvider() {
  const notReady = async () => { throw new ProviderError('not_configured', 'Gaana is not available yet.', 'gaana'); };
  return { id: 'gaana', isConfigured: () => false, search: notReady, resolvePlayback: notReady };
}
