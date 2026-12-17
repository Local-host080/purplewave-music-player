// Provider switches an Admin sets for everyone. Read-only here: changes go
// through a server-side, admin-checked RPC (Phase 2), never from this module.
//
// Fail-safe: a provider is enabled only when the server, or the last copy the
// server sent, says so. A failed load falls back to that copy; with no copy,
// every provider is treated as off. A missing or malformed row also means off.

import { PROVIDER_PRIORITY } from './trackModel.js';

export const GLOBAL_PROVIDER_SETTINGS_TABLE = 'pw_provider_settings';
export const GLOBAL_PROVIDER_SETTINGS_KEY = 'pw-global-provider-settings';

// Keeps only known providers with a real boolean; anything else stays off.
export function parseGlobalSettings(rows) {
  if (!Array.isArray(rows)) return null;
  const enabled = Object.fromEntries(PROVIDER_PRIORITY.map(id => [id, false]));
  for (const row of rows) {
    if (PROVIDER_PRIORITY.includes(row?.provider_id) && typeof row.enabled === 'boolean') enabled[row.provider_id] = row.enabled;
  }
  return enabled;
}

export function createGlobalProviderSettings({ client, storage } = {}) {
  const store = () => storage ?? globalThis.localStorage;
  let enabled = readCache();
  let source = enabled ? 'cache' : 'none';

  function readCache() {
    try {
      const cached = JSON.parse(store().getItem(GLOBAL_PROVIDER_SETTINGS_KEY));
      return cached && typeof cached === 'object' ? parseGlobalSettings(Object.entries(cached).map(([provider_id, on]) => ({ provider_id, enabled: on }))) : null;
    } catch { return null; }
  }

  // Resolves to { ok }. Never throws: a failure keeps the cached copy, if any.
  async function load() {
    let rows;
    try {
      const { data, error } = await client.from(GLOBAL_PROVIDER_SETTINGS_TABLE).select('provider_id, enabled');
      if (error) throw error;
      rows = parseGlobalSettings(data);
      if (!rows) throw new Error('Unexpected provider settings response.');
    } catch {
      source = enabled ? 'cache' : 'none';
      return { ok: false };
    }
    enabled = rows;
    source = 'server';
    try { store().setItem(GLOBAL_PROVIDER_SETTINGS_KEY, JSON.stringify(enabled)); } catch { /* keep in memory */ }
    return { ok: true };
  }

  const isEnabled = id => enabled?.[id] === true;

  // source: 'server' (fresh), 'cache' (last known copy) or 'none' (all off).
  const snapshot = () => ({ source, enabled: Object.fromEntries(PROVIDER_PRIORITY.map(id => [id, isEnabled(id)])) });

  return { load, isEnabled, snapshot };
}

// True when switching `id` off would leave no provider both enabled and
// configured. Admins may still do it; the UI shows a warning instead.
export function wouldDisableLastWorkingProvider({ enabled, configured }, id) {
  const working = PROVIDER_PRIORITY.filter(p => enabled[p] && configured[p]);
  return working.length === 1 && working[0] === id;
}
