// Together Mode rooms and their members, keyed by the Supabase project the build
// talks to (taken from VITE_SUPABASE_URL). These mirror the server-side room
// policies of each project; the database remains the real enforcement point.
const ROOMS_BY_SUPABASE_PROJECT = Object.freeze({
  // Production
  lilwdyxusazhmdijhxzc: Object.freeze({
    'purplewave-private': Object.freeze([
      '0f86bdcd-85bd-4f55-b91f-443ed3a5ef7b',
      'e976d007-5068-4093-bb3b-c469ee345ed4',
    ]),
  }),
  // Test_purplewave: the owner's pair and the testers' pair have separate rooms.
  txoezowtmrhrltnkzpsw: Object.freeze({
    'purplewave-private': Object.freeze([
      '221500ab-9ba4-494b-8de0-77fbdd19d1c0',
      'c90f60e2-fd86-4f6c-93cc-d2d7ec31f8c1',
    ]),
    'purplewave-testers': Object.freeze([
      'd7556f6b-5b54-4fb0-a1fa-358c7d611e3f',
      '98f1aa6d-ff4e-40c0-871d-a602233029df',
    ]),
  }),
});

// The rooms of the project behind the given URL, or none when the URL is
// missing, malformed or belongs to an unknown project (fail closed).
function roomsFor(supabaseUrl) {
  let hostname;
  try {
    const url = new URL(supabaseUrl);
    if (url.protocol !== 'https:') return [];
    hostname = url.hostname;
  } catch {
    return [];
  }
  const match = /^([a-z0-9]+)\.supabase\.co$/.exec(hostname);
  return match && Object.hasOwn(ROOMS_BY_SUPABASE_PROJECT, match[1])
    ? Object.entries(ROOMS_BY_SUPABASE_PROJECT[match[1]])
    : [];
}

// Every account that may use a room in this project.
export function getAllowedRoomUserIds(supabaseUrl) {
  return new Set(roomsFor(supabaseUrl).flatMap(([, ids]) => ids));
}

// The one room this account belongs to, or null.
export function getRoomIdForUser(userId, supabaseUrl = import.meta.env?.VITE_SUPABASE_URL) {
  return roomsFor(supabaseUrl).find(([, ids]) => ids.includes(userId))?.[0] ?? null;
}

// The accounts of one room (used to tell the partner apart in Together Mode presence).
export function getRoomMemberIds(roomId, supabaseUrl = import.meta.env?.VITE_SUPABASE_URL) {
  return [...(roomsFor(supabaseUrl).find(([id]) => id === roomId)?.[1] ?? [])];
}

export function isAllowedRoomUser(userId, supabaseUrl = import.meta.env?.VITE_SUPABASE_URL) {
  return getRoomIdForUser(userId, supabaseUrl) !== null;
}
