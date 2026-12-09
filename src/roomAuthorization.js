export const ALLOWED_ROOM_USER_IDS = new Set([
  '0f86bdcd-85bd-4f55-b91f-443ed3a5ef7b',
  'e976d007-5068-4093-bb3b-c469ee345ed4',
]);

export function isAllowedRoomUser(userId) {
  return typeof userId === 'string' && ALLOWED_ROOM_USER_IDS.has(userId);
}
