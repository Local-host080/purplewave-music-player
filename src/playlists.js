// Playlists live in Supabase (pw_personal_playlists + pw_personal_playlist_tracks). A playlist
// with room_id set is shared with the other member of that Together room; RLS enforces who
// can see or change what, so this module only shapes rows for the app. Both room members can
// rename or delete a shared playlist and add or remove its songs; only the creator can share or unshare it.

const LEGACY_KEY = 'pw-playlists';
const thumb = id => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

// App shape: { id, name, ownerId, roomId, ids, tracks }.
export function toPlaylist(row) {
  const tracks = [...(row.pw_personal_playlist_tracks || [])]
    .sort((a, b) => String(a.added_at).localeCompare(String(b.added_at)))
    .map(t => ({ id: t.video_id, title: t.title, artist: t.artist || '', duration: 'YouTube', thumbnail: t.thumbnail || thumb(t.video_id) }));
  return { id: row.id, name: row.name, ownerId: row.user_id, roomId: row.room_id || null, ids: tracks.map(t => t.id), tracks };
}

export async function loadPlaylists(supabase) {
  const { data, error } = await supabase.from('pw_personal_playlists')
    .select('id, name, user_id, room_id, created_at, pw_personal_playlist_tracks(video_id, title, artist, thumbnail, added_at)')
    .order('created_at', { ascending: true });
  return error ? { error } : { data: (data || []).map(toPlaylist) };
}

export async function createPlaylist(supabase, userId, name, roomId = null) {
  const { data, error } = await supabase.from('pw_personal_playlists')
    .insert({ user_id: userId, name, room_id: roomId }).select('id, name, user_id, room_id').single();
  return error ? { error } : { data: toPlaylist(data) };
}

export async function addPlaylistTrack(supabase, playlistId, track) {
  return supabase.from('pw_personal_playlist_tracks').upsert(
    { playlist_id: playlistId, video_id: track.id, title: track.title || 'Untitled', artist: track.artist || '', thumbnail: track.thumbnail || thumb(track.id) },
    { onConflict: 'playlist_id,video_id', ignoreDuplicates: true });
}

// Renaming, deleting and sharing return the rows changed: none means the playlist is gone or no longer shared with this account
// (RLS hides it, so the database changes nothing and reports no error).
export async function renamePlaylist(supabase, playlistId, name) {
  return supabase.from('pw_personal_playlists').update({ name }).eq('id', playlistId).select('id');
}

// No row removed is fine when the partner removed the song first, but not when the playlist itself is gone.
export async function removePlaylistTrack(supabase, playlistId, videoId) {
  const { data, error } = await supabase.from('pw_personal_playlist_tracks').delete()
    .eq('playlist_id', playlistId).eq('video_id', videoId).select('video_id');
  if (error || data?.length) return { error };
  const playlist = await supabase.from('pw_personal_playlists').select('id').eq('id', playlistId);
  return { error: playlist.error, gone: !playlist.error && !playlist.data?.length };
}

// Songs go too (ON DELETE CASCADE). A shared playlist disappears for both room members.
export async function deletePlaylist(supabase, playlistId) {
  return supabase.from('pw_personal_playlists').delete().eq('id', playlistId).select('id');
}

export async function setPlaylistRoom(supabase, playlistId, roomId) {
  return supabase.from('pw_personal_playlists').update({ room_id: roomId }).eq('id', playlistId).select('id');
}

// Playlists made before this change exist only in this browser's localStorage. Copy the ones
// worth keeping (any with songs, or renamed from the old default) into the signed-in account
// once, then forget the local copy.
export async function migrateLocalPlaylists(supabase, userId, storage = localStorage) {
  let local;
  try { local = JSON.parse(storage.getItem(LEGACY_KEY)); } catch { local = null; }
  if (!Array.isArray(local)) return false;
  for (const p of local) {
    const tracks = (p.tracks || []).filter(t => p.ids?.includes(t.id));
    if (!tracks.length && (p.id === 'mix' || !p.name?.trim())) continue;
    const created = await createPlaylist(supabase, userId, p.name.trim());
    if (created.error) return false; // keep the local copy and try again next time
    for (const t of tracks) {
      const { error } = await addPlaylistTrack(supabase, created.data.id, t);
      if (error) return false;
    }
  }
  storage.removeItem(LEGACY_KEY);
  return true;
}
