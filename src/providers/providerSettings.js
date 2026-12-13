// One-tap off switch for the unofficial providers (JioSaavn and Gaana).
// YouTube cannot be switched off. The choice is remembered per device.

export const EXTERNAL_PROVIDERS_KEY = 'pw-external-providers';

export function createProviderSettings({ storage } = {}) {
  let unsaved = null; // holds the choice when storage refuses the write
  const store = () => storage ?? globalThis.localStorage;

  function externalEnabled() {
    if (unsaved !== null) return unsaved;
    try { return store().getItem(EXTERNAL_PROVIDERS_KEY) !== 'off'; } catch { return true; }
  }

  function setExternalEnabled(enabled) {
    try {
      store().setItem(EXTERNAL_PROVIDERS_KEY, enabled ? 'on' : 'off');
      unsaved = null;
    } catch {
      unsaved = Boolean(enabled);
    }
  }

  const isEnabled = id => id === 'youtube' || externalEnabled();

  return { externalEnabled, setExternalEnabled, isEnabled };
}
