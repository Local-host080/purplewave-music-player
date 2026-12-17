// Together Mode allowlists, keyed by the Supabase project the build talks to
// (taken from VITE_SUPABASE_URL). These mirror the server-side room policies
// of each project; the database remains the real enforcement point.
const ROOM_USER_IDS_BY_SUPABASE_PROJECT = Object.freeze({
  // Production
  lilwdyxusazhmdijhxzc: Object.freeze([
    '0f86bdcd-85bd-4f55-b91f-443ed3a5ef7b',
    'e976d007-5068-4093-bb3b-c469ee345ed4',
  ]),
  // Test_purplewave
  txoezowtmrhrltnkzpsw: Object.freeze([
    'd7556f6b-5b54-4fb0-a1fa-358c7d611e3f',
    '98f1aa6d-ff4e-40c0-871d-a602233029df',
  ]),
});

// Returns the allowlist for the given Supabase URL, or an empty set when the
// URL is missing, malformed or belongs to an unknown project (fail closed).
export function getAllowedRoomUserIds(supabaseUrl) {
  let hostname;
  try {
    const url = new URL(supabaseUrl);
    if (url.protocol !== 'https:') return new Set();
    hostname = url.hostname;
  } catch {
    return new Set();
  }
  const match = /^([a-z0-9]+)\.supabase\.co$/.exec(hostname);
  const ids = match && Object.hasOwn(ROOM_USER_IDS_BY_SUPABASE_PROJECT, match[1])
    ? ROOM_USER_IDS_BY_SUPABASE_PROJECT[match[1]]
    : [];
  return new Set(ids);
}

export function isAllowedRoomUser(userId, supabaseUrl = import.meta.env?.VITE_SUPABASE_URL) {
  return typeof userId === 'string' && getAllowedRoomUserIds(supabaseUrl).has(userId);
}
