import { act, cleanup, fireEvent } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { bothListening, getWorld, join, loadApps, startWorld, tick, OWNER, PARTNER, SONGS } from './twoDeviceHarness.jsx';

// Phase 13: one queue for the two members of a room. Two copies of the app against a simulated server that
// follows the rules of the database functions; the functions themselves are checked by
// supabase/proposals/20261223_test_shared_queue.test.sql.
const [S1, S2, S3, S4, S5] = SONGS;
beforeAll(async () => { vi.stubEnv('VITE_SUPABASE_URL', 'https://txoezowtmrhrltnkzpsw.supabase.co'); vi.stubEnv('VITE_YOUTUBE_API_KEY', 'test-key'); await loadApps(); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); delete window.YT; });

const songEnds = async (...devices) => { devices.forEach(d => act(() => d.player.set(0))); await tick(3000); };
const tracks = () => getWorld().server.commands.filter(c => c.command_type === 'track').map(c => c.current_video_id);

describe('building the queue together', () => {
  it('both see every song, who added it and the order, without a refresh', async () => {
    const { A, B, server } = await bothListening();
    A.enqueue(S2); await tick(400);
    expect(A.toast()).toBe('Added to the shared queue');
    expect(B.toast()).toMatch(/^(Cuttu|Meghudii) added Song 2 to the queue$/);
    B.enqueue(S3); await tick(400);
    expect(A.queue()).toEqual([['Song 2', 'me'], ['Song 3', 'partner']]);
    expect(B.queue()).toEqual([['Song 2', 'partner'], ['Song 3', 'me']]);
    expect(A.openQueue().querySelector('.queue-entry em').textContent).toBe('Next');
    expect(server.row.command_seq).toBe(1); // no playback command
  });

  it('songs added at the same moment have one order on both devices, whichever message arrives first', async () => {
    const { A, B, server } = await bothListening({ netA: { requestDelays: [40, 90], eventDelays: [60, 400, 60] }, netB: { eventDelays: [60, 500, 60] } });
    A.enqueue(S2); B.enqueue(S3); await tick(1500);
    expect(server.songs()).toEqual(['Song 3', 'Song 2']);
    expect([A.songs(), B.songs()]).toEqual([server.songs(), server.songs()]);
  });

  it('the same song added by both at once is queued once', async () => {
    const { A, B } = await bothListening();
    A.enqueue(S2); B.enqueue(S2); await tick(600);
    expect(A.queue()).toEqual([['Song 2', 'me']]);
    expect(B.queue()).toEqual([['Song 2', 'partner']]);
    A.enqueue(S2); await tick(300);
    expect(A.toast()).toBe('Already in the shared queue');
    expect(A.songs()).toEqual(['Song 2']);
  });

  it('a request whose answer was lost is repeated with the same ID and adds one song', async () => {
    const { A, B } = await bothListening();
    A.net.loseAnswer = true;
    A.enqueue(S2); await tick(800);
    const sent = A.rpc.filter(r => r.fn === 'pw_add_to_room_queue').map(r => r.args.p_request_id);
    expect(sent).toHaveLength(2);
    expect(new Set(sent).size).toBe(1);
    expect([A.songs(), B.songs(), A.toast()]).toEqual([['Song 2'], ['Song 2'], 'Added to the shared queue']);
  });

  it('a late repeat does not bring back a song that was removed meanwhile', async () => {
    const { A, B } = await bothListening({ netA: { requestDelays: [40, 40, 2000, 40] } });
    A.net.loseAnswer = true;
    A.enqueue(S2); await tick(500);
    fireEvent.click(A.unqueue(S2)); await tick(3000);
    expect([A.songs(), B.songs()]).toEqual([[], []]);
  });

  it('each person can remove only their own songs, and the partner is told', async () => {
    const { A, B } = await bothListening();
    A.enqueue(S2); await tick(300); B.enqueue(S3); await tick(300);
    B.openQueue();
    expect([Boolean(B.unqueue(S2)), Boolean(B.unqueue(S3))]).toEqual([false, true]);
    A.openQueue();
    fireEvent.click(A.unqueue(S2)); await tick(0);
    expect(A.songs()).toEqual(['Song 3']); // at once
    await tick(400);
    expect(B.songs()).toEqual(['Song 3']);
    expect(B.toast()).toMatch(/removed Song 2 from the queue$/);
  });

  it('adding and removing never touches the player of either device', async () => {
    const { A, B } = await bothListening();
    const before = [A, B].map(d => d.player.log.length);
    A.enqueue(S2); B.enqueue(S3); await tick(400);
    A.openQueue(); fireEvent.click(A.unqueue(S2)); await tick(400);
    expect([A, B].map(d => d.player.log.length)).toEqual(before);
    expect([A.playing(), B.playing()]).toEqual([true, true]);
  });

  it('messages delivered twice, late or out of order do not duplicate or restore a song', async () => {
    const { A, B } = await bothListening();
    B.net.hold = true;
    A.enqueue(S2); await tick(300); A.enqueue(S3); await tick(300);
    A.openQueue(); fireEvent.click(A.unqueue(S2)); await tick(300);
    B.release([2, 0, 1, 0, 2]); await tick(500);
    expect(B.songs()).toEqual(['Song 3']);
  });
});

describe('playing from the queue', () => {
  it('the end of a song plays the next queued song on both, once, with its title', async () => {
    const { A, B, server } = await bothListening();
    B.enqueue(S4); await tick(300); A.enqueue(S2); await tick(300);
    await songEnds(A, B);
    expect(tracks()).toEqual([S1.id, S4.id]);
    expect([A.song(), B.song()]).toEqual([S4.id, S4.id]);
    expect([A.title(), B.title()]).toEqual(['Song 4', 'Song 4']);
    expect([A.songs(), B.songs(), server.songs()]).toEqual([['Song 2'], ['Song 2'], ['Song 2']]);
    expect(A.toast()).not.toMatch(/removed/);
  });

  it('a song known only from the queue keeps its title on the partner device', async () => {
    startWorld(); const A = await join('A'); await tick(500); await A.search(); A.pick(S1); await tick(1500);
    const B = await join('B'); await tick(3000); // B has not searched for anything
    A.enqueue(S5); await tick(400); A.next(); await tick(2000);
    expect([B.song(), B.title()]).toEqual([S5.id, 'Song 5']);
  });

  it('either person can press Next, and shuffle does not change the order', async () => {
    const { A, B } = await bothListening();
    A.enqueue(S2); await tick(300); A.enqueue(S3); await tick(300); A.enqueue(S4); await tick(300);
    fireEvent.click(B.container.querySelector('.player-bar [aria-label="Shuffle"]'));
    B.next(); await tick(1500);
    B.next(); await tick(1500);
    expect(tracks()).toEqual([S1.id, S2.id, S3.id]);
    expect([A.song(), B.song(), A.songs()]).toEqual([S3.id, S3.id, ['Song 4']]);
  });

  it('Next pressed on both at the same moment moves on by one song, not two', async () => {
    const { A, B } = await bothListening();
    A.enqueue(S2); await tick(300); A.enqueue(S3); await tick(300);
    A.next(); B.next(); await tick(3000);
    expect(tracks()).toEqual([S1.id, S2.id]);
    expect([A.song(), B.song(), A.songs(), B.songs()]).toEqual([S2.id, S2.id, ['Song 3'], ['Song 3']]);
    expect([A.playing(), B.playing()]).toEqual([true, true]);
  });

  it('Next pressed twice quickly on one device plays the second song', async () => {
    const { A, B } = await bothListening();
    A.enqueue(S2); await tick(300); A.enqueue(S3); await tick(300);
    A.next(); await tick(0); A.next(); await tick(3000);
    expect([A.song(), B.song(), A.songs(), B.songs()]).toEqual([S3.id, S3.id, [], []]);
  });

  it('a song removed just before Next reaches the server is skipped for the one after it', async () => {
    const { A, B } = await bothListening();
    B.enqueue(S2); await tick(300); B.enqueue(S3); await tick(300);
    A.net.hold = true; // the removal has not reached A yet
    B.openQueue(); fireEvent.click(B.unqueue(S2)); await tick(200);
    A.next(); await tick(500);
    A.net.hold = false; A.release(); await tick(3000);
    expect(tracks()).toEqual([S1.id, S3.id]);
    expect([A.song(), B.song(), A.title()]).toEqual([S3.id, S3.id, 'Song 3']);
  });

  it('a removal that arrives after the song has started changes nothing', async () => {
    const { A, B } = await bothListening({ netB: { requestDelays: [40, 400] } });
    B.enqueue(S2); await tick(300);
    B.openQueue(); fireEvent.click(B.unqueue(S2));
    A.next(); await tick(800);
    expect(B.toast()).toBe('That song had already left the queue');
    await tick(2200);
    expect([A.song(), B.song(), A.playing(), B.playing()]).toEqual([S2.id, S2.id, true, true]);
  });

  it('when the person who controls playback has left, the other device plays the queue on', async () => {
    const { A, B, server } = await bothListening();
    A.enqueue(S2); await tick(300);
    A.close();
    await songEnds(B); await tick(6000);
    expect(B.song()).toBe(S2.id);
    expect(server.row.command_by).toBe(PARTNER);
    const back = await join('A'); await tick(3000);
    expect([back.song(), back.songs()]).toEqual([S2.id, []]);
  });

  it('with an empty queue PurpleWave picks the next song as before, and both play it', async () => {
    const { A, B } = await bothListening();
    await songEnds(A, B);
    expect(tracks()).toHaveLength(2);
    expect(A.song()).not.toBe(S1.id);
    expect(B.song()).toBe(A.song());
  });

  it('a song queued while PurpleWave is still searching for the next one plays instead', async () => {
    startWorld(); const B = await join('B'); await tick(500); await B.search(); B.pick(S1); await tick(1500);
    let answer;
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ items: [] }) })));
    const A = await join('A'); await tick(3000); // knows no songs, so Next has to search
    fetch.mockImplementation(() => new Promise(resolve => { answer = () => resolve({ ok: true, json: async () => ({ items: [{ id: { videoId: S4.id }, snippet: { title: S4.title, channelTitle: S4.artist, thumbnails: {} } }] }) }); }));
    A.next(); await tick(300);
    expect(answer).toBeTypeOf('function');
    B.enqueue(S5); await tick(400);
    answer(); await tick(3000);
    expect(tracks()).toEqual([S1.id, S5.id]);
    expect([A.song(), B.song()]).toEqual([S5.id, S5.id]);
  });
});

describe('interruptions', () => {
  it('a device that was offline has the right queue after reconnecting, and cannot change it meanwhile', async () => {
    const { A, B } = await bothListening();
    A.enqueue(S2); await tick(300);
    B.disconnect(); await tick(100);
    expect(B.openQueue().textContent).toContain('Reconnecting to your room');
    A.enqueue(S3); await tick(300); A.openQueue(); fireEvent.click(A.unqueue(S2)); await tick(300); A.enqueue(S4); await tick(300);
    B.enqueue(S5); await tick(300);
    expect(B.toast()).toMatch(/^Not connected to your room/);
    B.reconnect(); await tick(1500);
    expect([B.songs(), A.songs()]).toEqual([['Song 3', 'Song 4'], ['Song 3', 'Song 4']]);
  });

  it('a lost message is recovered by the regular room check', async () => {
    const { A, B } = await bothListening();
    B.net.drop = true;
    A.enqueue(S2); await tick(500);
    expect(B.songs()).toEqual([]);
    await tick(16000);
    expect(B.songs()).toEqual(['Song 2']);
  });

  it('a queue that could not be read says so and is read again', async () => {
    const { A, B } = await bothListening();
    B.close();
    const again = await join('B', { net: { failQueue: true } }); await tick(2000);
    expect(again.openQueue().textContent).toContain('Could not load the queue');
    expect(again.song()).toBe(S1.id); // playback does not depend on it
    A.enqueue(S2); await tick(400);
    again.net.failQueue = false; await tick(16000);
    expect(again.songs()).toEqual(['Song 2']);
  });

  it('the queue is read only when it has changed', async () => {
    const { A, B } = await bothListening();
    const before = B.reads.filter(r => r === 'queue').length;
    await tick(35000);
    expect(B.reads.filter(r => r === 'queue').length).toBe(before);
    A.enqueue(S2); await tick(500);
    expect(B.reads.filter(r => r === 'queue').length).toBe(before + 1);
  });

  it('a database without the shared queue keeps the queue of each device as it was', async () => {
    const { A, B } = await bothListening({ room: { queue_rev: undefined } });
    A.enqueue(S2); await tick(300);
    expect([A.toast(), A.songs(), B.songs()]).toEqual(['Added to queue', ['Song 2'], []]);
    A.next(); await tick(1500);
    expect(A.song()).toBe(S2.id);
    expect(A.rpc.every(r => r.fn === 'pw_publish_room_command' && !('p_queue_entry_id' in r.args))).toBe(true);
  });
});

describe('privacy', () => {
  const personal = async d => { d.settings(); await d.mode_('Personal'); await tick(500); };

  it('Personal Mode has its own queue: nothing goes to or comes from the room', async () => {
    const { A, B, server } = await bothListening();
    await personal(B);
    const reads = B.reads.length;
    A.enqueue(S2); await tick(500);
    B.container.querySelector('.search-box input').value && await B.search();
    B.enqueue(S3); await tick(16000);
    expect(B.songs()).toEqual(['Song 3']);
    expect(server.songs()).toEqual(['Song 2']);
    expect([B.reads.length - reads, B.toast().includes('added')]).toEqual([0, false]);
    B.next(); await tick(1500);
    expect([B.song(), A.song(), server.songs()]).toEqual([S3.id, S1.id, ['Song 2']]);
  });

  it('leaving Together Mode shows the personal queue again, without shared songs, on screen or on the device', async () => {
    const { A, B } = await bothListening();
    await personal(B); await B.search(); B.enqueue(S5); await tick(300);
    B.settings(); await B.mode_('Together'); await tick(3000);
    A.enqueue(S2); await tick(500);
    B.enqueue(S3); await tick(400);
    B.pick(S5); await tick(1500); // played for both; it stays in B's personal queue
    expect(B.songs()).toEqual(['Song 2', 'Song 3']);
    await tick(2500);
    const saved = Object.keys(localStorage).filter(k => k.includes(PARTNER)).map(k => JSON.parse(localStorage.getItem(k))).find(v => v?.queue);
    expect(saved.queue.map(t => t.title)).toEqual(['Song 5']);
    await personal(B);
    expect(B.songs()).toEqual([]); // the song playing now is not listed as next
    B.next(); await tick(1500); B.close();
    const again = await join('B', { mode: 'personal' }); await tick(1500);
    expect(again.songs()).toEqual([]);
    expect(again.openQueue().textContent).not.toMatch(/Song [23]/);
  });

  it('coming back to Together Mode loads the queue afresh, without old songs or old news', async () => {
    const { A, B } = await bothListening();
    A.enqueue(S2); await tick(3000);
    await personal(B);
    A.openQueue(); fireEvent.click(A.unqueue(S2)); await tick(300); A.enqueue(S3); await tick(3000);
    B.net.readDelays.push(400, 400, 400);
    B.settings(); await B.mode_('Together'); await tick(500);
    expect(B.openQueue().textContent).not.toContain('Song 2');
    await tick(1200);
    expect(B.songs()).toEqual(['Song 3']);
    expect(B.toast()).not.toMatch(/added|removed/);
  });

  it('the next account on the same device sees nothing of the queue, and a late answer does not bring it back', async () => {
    const { A, B, server } = await bothListening();
    A.enqueue(S2); await tick(400);
    expect(B.songs()).toEqual(['Song 2']);
    B.net.readDelays.push(1500);
    A.enqueue(S3); await tick(200);
    B.signIn('3b1d6f0e-7a2c-4c55-9a51-2f0f4b7d9e10'); await tick(3000);
    expect(B.songs()).toEqual([]);
    await B.search(); B.enqueue(S4); await tick(400);
    expect(B.toast()).toBe('Added to queue'); // its own
    expect(server.songs()).toEqual(['Song 2', 'Song 3']);
  });

  it('a member of another room who signs in on the same device never sees this room\'s queue', async () => {
    const { A, B } = await bothListening();
    A.enqueue(S2); await tick(400);
    expect(B.songs()).toEqual(['Song 2']);
    B.signIn('d7556f6b-5b54-4fb0-a1fa-358c7d611e3f'); // purplewave-testers
    B.openQueue();
    expect(B.openQueue().textContent).not.toContain('Song 2');
    await tick(3000);
    expect(B.openQueue().textContent).not.toContain('Song 2');
    B.signIn(PARTNER); await tick(3000);
    expect([B.songs(), B.toast()]).toEqual([['Song 2'], '']); // loaded again, not announced as new
  });

  it('an account outside the room is refused by the server', async () => {
    await bothListening();
    const { server } = getWorld();
    const add = { p_room_id: 'purplewave-private', p_request_id: 'x', p_video_id: S2.id, p_title: 'x', p_artist: '' };
    expect(server.changeQueue('3b1d6f0e-7a2c-4c55-9a51-2f0f4b7d9e10', 'pw_add_to_room_queue', add).error).toBeTruthy();
    expect(server.changeQueue(OWNER, 'pw_add_to_room_queue', { ...add, p_room_id: 'purplewave-testers' }).error).toBeTruthy();
    expect(server.songs()).toEqual([]);
  });
});
