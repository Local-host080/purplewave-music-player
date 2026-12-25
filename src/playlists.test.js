import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { toPlaylist, migrateLocalPlaylists, renamePlaylist, removePlaylistTrack, deletePlaylist } from './playlists.js';

// A tiny stand-in for the Supabase query builder: records inserts/upserts and hands back ids.
function fakeSupabase({ failOn } = {}) {
  const calls = [];
  let nextId = 1;
  const from = table => ({
    insert: row => ({ select: () => ({ single: async () => {
      calls.push({ table, op: 'insert', row });
      return failOn === table ? { error: { message: 'nope' } } : { data: { id: nextId++, ...row } };
    } }) }),
    upsert: async (row, options) => { calls.push({ table, op: 'upsert', row, options }); return failOn === table ? { error: { message: 'nope' } } : { error: null }; },
  });
  return { calls, client: { from } };
}

function memoryStorage(value) {
  const store = new Map(value === undefined ? [] : [['pw-playlists', JSON.stringify(value)]]);
  return { getItem: k => store.get(k) ?? null, removeItem: k => store.delete(k), has: k => store.has(k) };
}

describe('toPlaylist', () => {
  it('orders songs by when they were added and keeps sharing info', () => {
    const p = toPlaylist({ id: 7, name: 'Road trip', user_id: 'u1', room_id: 'purplewave-private', pw_personal_playlist_tracks: [
      { video_id: 'b', title: 'B', added_at: '2026-12-21T10:00:02Z' },
      { video_id: 'a', title: 'A', artist: 'X', thumbnail: 't', added_at: '2026-12-21T10:00:01Z' },
    ] });
    assert.deepEqual([p.id, p.name, p.ownerId, p.roomId, p.ids], [7, 'Road trip', 'u1', 'purplewave-private', ['a', 'b']]);
    assert.equal(p.tracks[1].thumbnail, 'https://i.ytimg.com/vi/b/hqdefault.jpg');
  });
});

describe('migrateLocalPlaylists', () => {
  it('copies browser-only playlists with songs into the account, skips the empty default, then forgets them', async () => {
    const { client, calls } = fakeSupabase();
    const storage = memoryStorage([
      { id: 'mix', name: 'My Playlist', ids: [] },
      { id: 'x', name: 'Chill ', ids: ['v1'], tracks: [{ id: 'v1', title: 'Song' }, { id: 'gone', title: 'Removed' }] },
      { id: 'y', name: 'Empty but named', ids: [] },
    ]);
    assert.equal(await migrateLocalPlaylists(client, 'u1', storage), true);
    assert.deepEqual(calls.filter(c => c.op === 'insert').map(c => c.row), [
      { user_id: 'u1', name: 'Chill', room_id: null },
      { user_id: 'u1', name: 'Empty but named', room_id: null },
    ]);
    assert.deepEqual(calls.filter(c => c.op === 'upsert').map(c => c.row.video_id), ['v1']);
    assert.equal(storage.has('pw-playlists'), false);
  });

  it('keeps the local copy when saving fails', async () => {
    const { client } = fakeSupabase({ failOn: 'pw_personal_playlist_tracks' });
    const storage = memoryStorage([{ id: 'x', name: 'Chill', ids: ['v1'], tracks: [{ id: 'v1', title: 'Song' }] }]);
    assert.equal(await migrateLocalPlaylists(client, 'u1', storage), false);
    assert.equal(storage.has('pw-playlists'), true);
  });

  it('does nothing when there is no local copy', async () => {
    const { client, calls } = fakeSupabase();
    assert.equal(await migrateLocalPlaylists(client, 'u1', memoryStorage()), false);
    assert.deepEqual(calls, []);
  });
});

describe('editing a playlist', () => {
  // Records the table, the operation and the filters of each query; `rows` are the answers, in order.
  function recorder(...rows) {
    const seen = [];
    const client = { from: table => {
      const q = { table, filters: [] };
      seen.push(q);
      const chain = { eq: (k, v) => { q.filters.push([k, v]); return chain; }, select: cols => { q.returning = cols; return chain; }, then: r => r({ data: rows.shift(), error: null }) };
      return { select: cols => { q.op = 'select'; return chain.select(cols); }, update: values => { q.op = 'update'; q.values = values; return chain; }, delete: () => { q.op = 'delete'; return chain; } };
    } };
    return { seen, client };
  }

  // Rename and delete ask for the changed rows back, so a playlist that is gone (none changed) can be told apart.
  it('renames only the chosen playlist', async () => {
    const { seen, client } = recorder();
    await renamePlaylist(client, 7, 'Late night');
    assert.deepEqual(seen, [{ table: 'pw_personal_playlists', op: 'update', values: { name: 'Late night' }, filters: [['id', 7]], returning: 'id' }]);
  });

  it('deletes only the chosen playlist', async () => {
    const { seen, client } = recorder();
    await deletePlaylist(client, 7);
    assert.deepEqual(seen, [{ table: 'pw_personal_playlists', op: 'delete', filters: [['id', 7]], returning: 'id' }]);
  });

  it('removes one song from one playlist', async () => {
    const { seen, client } = recorder([{ video_id: 'v1' }]);
    assert.equal((await removePlaylistTrack(client, 7, 'v1')).gone, undefined);
    assert.deepEqual(seen, [{ table: 'pw_personal_playlist_tracks', op: 'delete', filters: [['playlist_id', 7], ['video_id', 'v1']], returning: 'video_id' }]);
  });

  it('when no song was removed, tells a playlist that is gone from a song that was already removed', async () => {
    assert.equal((await removePlaylistTrack(recorder([], [{ id: 7 }]).client, 7, 'v1')).gone, false);
    assert.equal((await removePlaylistTrack(recorder([], []).client, 7, 'v1')).gone, true);
  });
});
