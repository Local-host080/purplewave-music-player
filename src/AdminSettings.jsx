// Admin-only provider switches that apply to everyone.
// Whether this shows is decided by the server (pw_is_admin), and the server
// re-checks Admin on every change (pw_set_provider_enabled). Hiding this panel
// is convenience, not the security boundary.
import React, { useEffect, useState } from 'react';
import { PROVIDER_PRIORITY } from './providers/trackModel.js';
import { createGlobalProviderSettings, wouldDisableLastWorkingProvider } from './providers/globalProviderSettings.js';
import { createJioSaavnProvider } from './providers/jiosaavnProvider.js';
import { createGaanaProvider } from './providers/gaanaProvider.js';

const NAMES = { jiosaavn: 'JioSaavn', gaana: 'Gaana', youtube: 'YouTube' };
const UNAVAILABLE_TEXT = 'Unavailable; authorised integration required';
const ROLES = { jiosaavn: 'Primary', gaana: 'First fallback', youtube: 'Final fallback' };

function errorText(error) {
  if (error?.code === '42501') return 'Only an Admin can change provider settings.';
  if (error?.code === '22023') return 'That provider is not recognised.';
  return 'Could not save the change. Check your connection and try again.';
}

export default function AdminSettings({ client, youtubeConfigured, storage, onChange }) {
  const [global] = useState(() => createGlobalProviderSettings({ client, storage }));
  const [configured] = useState(() => ({
    jiosaavn: createJioSaavnProvider().isConfigured(),
    gaana: createGaanaProvider().isConfigured(),
    youtube: Boolean(youtubeConfigured),
  }));
  const [isAdmin, setIsAdmin] = useState(false);
  const [snapshot, setSnapshot] = useState(null);
  const [confirming, setConfirming] = useState(null);
  const [busy, setBusy] = useState(null);
  const [message, setMessage] = useState(null);

  async function loadSettings() {
    await global.load();
    setSnapshot(global.snapshot());
  }

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const { data, error } = await client.rpc('pw_is_admin');
        if (!active || error || data !== true) return;
        setIsAdmin(true);
        await global.load();
        if (active) setSnapshot(global.snapshot());
      } catch { /* not shown: treated as not an Admin */ }
    })();
    return () => { active = false; };
  }, [client, global]);

  if (!isAdmin) return null;

  const loaded = snapshot?.source === 'server';

  async function change(id, enabled, confirmed = false) {
    if (!enabled && !confirmed && wouldDisableLastWorkingProvider({ enabled: snapshot.enabled, configured }, id)) {
      setConfirming(id);
      return;
    }
    setConfirming(null);
    setBusy(id);
    setMessage(null);
    try {
      const { data, error } = await client.rpc('pw_set_provider_enabled', { p_provider: id, p_enabled: enabled });
      if (error) throw error;
      const now = data?.enabled ?? enabled;
      setSnapshot(current => ({ ...current, enabled: { ...current.enabled, [id]: now } }));
      setMessage({ kind: 'success', text: `${NAMES[id]} is now ${now ? 'on' : 'off'} for everyone.` });
      await global.load(); // refresh this device's saved copy
      onChange?.();
    } catch (error) {
      setMessage({ kind: 'error', text: errorText(error) });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="pw-admin-settings" aria-label="Admin Settings" role="region">
      <div className="pw-admin-heading"><span className="eyebrow">ADMIN SETTINGS</span><strong>Music providers for everyone</strong><span>Tried in this order. Turning one off makes everyone skip to the next one that is on.</span></div>
      {!loaded && snapshot && <div className="notice" role="alert">Could not load the current provider settings, so the switches are locked. <button className="text-button" type="button" onClick={loadSettings}>Try again</button></div>}
      {PROVIDER_PRIORITY.map((id, index) => {
        const on = Boolean(snapshot?.enabled[id]);
        const status = !configured[id]
          ? `${UNAVAILABLE_TEXT}${on ? ' · Switch is on but has no effect' : ''}`
          : loaded && on ? 'Active and configured' : `${loaded ? 'Off for everyone' : 'Status unknown'} · Configured`;
        // A provider without an authorised integration can be switched off but never on.
        const locked = !configured[id] && !on;
        return (
          <div className="pw-setting-row" key={id}>
            <div><strong>{index + 1}. {NAMES[id]} <small>· {ROLES[id]}</small></strong><span>{status}</span></div>
            <button className={`pw-toggle ${on ? 'on' : ''}`} role="switch" aria-checked={on} aria-label={`${NAMES[id]} for everyone`} disabled={!loaded || busy !== null || locked} onClick={() => change(id, !on)}><span/></button>
          </div>
        );
      })}
      {confirming && <div className="notice pw-admin-warning" role="alert">
        <span>Turning off {NAMES[confirming]} leaves no configured provider on. Playback will be unavailable for everyone until another provider is turned on.</span>
        <div><button className="sign-out-button" type="button" onClick={() => change(confirming, false, true)}>Turn off anyway</button><button className="text-button" type="button" onClick={() => setConfirming(null)}>Cancel</button></div>
      </div>}
      {message && <p className={`pw-admin-message ${message.kind}`} role={message.kind === 'error' ? 'alert' : 'status'}>{message.text}</p>}
    </div>
  );
}
