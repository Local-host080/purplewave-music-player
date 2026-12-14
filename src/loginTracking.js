import { supabase } from './supabaseClient';
import { detectBrowser } from './diagnostics.js';

// Best-effort: logs who signed in, when, and from roughly where/what device.
// Never throws — a failure here must not block sign-in.
export async function recordLoginEvent(userId) {
  if (!userId) return;

  const ua = navigator.userAgent || '';
  const { browser, platform } = detectBrowser(ua, { maxTouchPoints: navigator.maxTouchPoints });
  const device = /iOS|Android/.test(platform) ? 'Mobile' : 'Desktop';

  let geo = {};
  try {
    const res = await fetch('https://ipapi.co/json/');
    if (res.ok) {
      const data = await res.json();
      geo = {
        ip_address: data.ip || null,
        city: data.city || null,
        region: data.region || null,
        country: data.country_name || null,
      };
    }
  } catch {
    // Geo lookup is best-effort only.
  }

  try {
    await supabase.from('pw_login_events').insert({
      user_id: userId,
      user_agent: ua,
      os: platform,
      browser,
      device,
      ...geo,
    });
  } catch {
    // Never let tracking failures affect the sign-in flow.
  }
}
