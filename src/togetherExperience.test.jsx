import { act, cleanup, fireEvent } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { bothListening, getWorld, join, loadApps, startWorld, tick, OWNER, SONGS } from './twoDeviceHarness.jsx';

// Phase 14: what each person is told about the room and the other person. Two copies of the app against a
// simulated server, with presence.
const [S1, S2, S3, S4, S5] = SONGS;
const NAME = '(Cuttu|Meghudii)';
const by = text => new RegExp(`^${NAME} ${text}$`);
beforeAll(async () => { vi.stubEnv('VITE_SUPABASE_URL', 'https://txoezowtmrhrltnkzpsw.supabase.co'); vi.stubEnv('VITE_YOUTUBE_API_KEY', 'test-key'); await loadApps(); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); delete window.YT; delete navigator.onLine; });

// Every message shown on a device from now on, in order.
const listen = device => {
  const seen = []; let last = device.toast();
  const observer = new MutationObserver(() => { const now = device.toast(); if (now && now !== last) seen.push(now); last = now; });
  observer.observe(device.container, { childList: true, subtree: true, characterData: true });
  return seen;
};
const songEnds = async (...devices) => { devices.forEach(d => act(() => d.player.set(0))); await tick(3000); };
const personal = async d => { d.settings(); await d.mode_('Personal'); await tick(500); };
const together = async d => { d.settings(); await d.mode_('Together'); await tick(2000); };
const setOnline = value => { Object.defineProperty(navigator, 'onLine', { configurable: true, value }); act(() => { window.dispatchEvent(new Event(value ? 'online' : 'offline')); }); };

describe('who is in the room', () => {
  it('says whether the partner is here, and follows them leaving and coming back', async () => {
    startWorld(); const A = await join('A'); await tick(1000);
    expect(A.status()).toMatch(new RegExp(`^Together room connected · ${NAME} is away$`));
    let B = await join('B'); await tick(1000);
    expect(A.status()).toMatch(new RegExp(`· ${NAME} is here$`));
    expect(B.status()).toMatch(new RegExp(`· ${NAME} is here$`));
    B.close(); await tick(500);
    expect(A.status()).toMatch(/is away$/);
    await personal(A);
    expect(A.status()).toBe('Personal playback');
  });

  it('says once that the partner joined, but not for a short gap or after its own reconnect', async () => {
    startWorld(); const A = await join('A'); await tick(12000); const seen = listen(A);
    let B = await join('B'); await tick(3000);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatch(by('joined the room'));
    B.disconnect(); await tick(3000); B.reconnect(); await tick(3000);
    A.disconnect(); await tick(15000); A.reconnect(); await tick(3000);
    expect(seen).toHaveLength(1);
  });

  it('a partner in Personal Mode is away, and is told nothing about the room', async () => {
    const { A, B } = await bothListening();
    await personal(B); const seen = listen(B);
    expect(A.status()).toMatch(/is away$/);
    A.pick(S2); await tick(500); A.enqueue(S3); await tick(500); A.toggle(); await tick(3000);
    expect(seen).toEqual([]);
    expect(B.song()).toBe(S1.id);
    await personal(A);
    expect([A.status(), B.status()]).toEqual(['Personal playback', 'Personal playback']);
  });

  it('Home shows the song of the room and the next one when both are there, without needing shared activity', async () => {
    const { A, B } = await bothListening({ netB: { titles: true } });
    A.enqueue(S2); await tick(500);
    const strip = () => B.home().querySelector('.partner-activity').textContent;
    expect(strip()).toMatch(new RegExp(`^In the room with ${NAME}Song 1Next: Song 2$`));
    expect(B.home().querySelector('.home-greeting p').textContent).toBe('Listening together right now.');
    A.toggle(); await tick(500);
    expect(B.home().querySelector('.home-greeting p').textContent).toBe('You are both in the room.');
    A.close(); await tick(500);
    expect(strip()).toMatch(/^Nothing to show/);
    expect(JSON.stringify(getWorld().server.presence)).not.toContain('Song'); // nobody shares activity
  });
});

describe('what the partner did', () => {
  it('a song they pick, a pause, play and a jump are each said once, only to the other person', async () => {
    const { A, B } = await bothListening(); const [a, b] = [listen(A), listen(B)];
    A.pick(S4); await tick(3000);
    A.toggle(); await tick(3000);
    A.toggle(); await tick(3000);
    A.seek(80); await tick(16000);
    expect(b.map(t => t.replace(new RegExp(NAME), 'P'))).toEqual(['P played Song 4', 'P paused', 'P pressed play', 'P moved to 1:20']);
    expect(a).toEqual([]);
  });

  it('the same row again, a late row and the regular check say nothing more', async () => {
    const { A, B } = await bothListening(); const b = listen(B);
    A.pick(S2); await tick(3000);
    const row = { ...getWorld().server.row };
    B.deliver(row); B.deliver({ ...row, command_seq: 1, current_video_id: S1.id }); await tick(16000);
    expect(b).toHaveLength(1);
    expect(B.song()).toBe(S2.id);
  });

  it('going back to the room after playing something else here is not something the partner did', async () => {
    const { A, B } = await bothListening();
    A.pick(S2); await tick(3000);
    B.disconnect(); B.pick(S3); await tick(3000); const b = listen(B);
    B.reconnect(); await tick(3000);
    expect(B.song()).toBe(S2.id);
    expect(b).toEqual([]);
  });

  it('what this person does on another device of their own is not said to be the partner', async () => {
    const { A } = await bothListening(); const a = listen(A); const { server } = getWorld();
    server.publish(OWNER, { p_room_id: 'purplewave-private', p_video_id: S1.id, p_position: 20, p_is_playing: false, p_command_type: 'play_pause', p_command_id: 'my-phone' });
    await tick(3000);
    expect(A.playing()).toBe(false);
    expect(a).toEqual([]);
  });

  it('a song that simply follows the one before is not announced as something they did', async () => {
    const { A, B } = await bothListening();
    A.enqueue(S2); await tick(3000); A.enqueue(S3); await tick(3000);
    const [a, b] = [listen(A), listen(B)];
    await songEnds(A, B); await songEnds(A, B);
    expect([A.song(), B.song()]).toEqual([S3.id, S3.id]);
    expect([a, b]).toEqual([[], []]);
  });

  it('two songs that were played one right after the other are not reported as removed', async () => {
    const { A, B } = await bothListening();
    for (const s of [S2, S3, S4]) { A.enqueue(s); await tick(3000); }
    const b = listen(B);
    B.net.hold = true; // both messages reach B together, when both songs have already left the queue
    A.next(); await tick(1000); A.next(); await tick(1000);
    B.net.hold = false; B.release(); await tick(4000);
    expect(B.song()).toBe(S3.id);
    expect(B.songs()).toEqual(['Song 4']);
    expect(b.filter(t => /removed/.test(t))).toEqual([]);
  });

  it('songs played while this device was offline are not reported as removed', async () => {
    const { A, B } = await bothListening();
    for (const s of [S2, S3, S4]) { A.enqueue(s); await tick(3000); }
    B.disconnect(); const b = listen(B);
    A.next(); await tick(2000); A.next(); await tick(30000);
    B.reconnect(); await tick(3000);
    expect([B.song(), B.songs()]).toEqual([S3.id, ['Song 4']]);
    expect(b).toEqual([]);
  });

  it('a removal is still reported, also after a pause and a song change', async () => {
    const { A, B } = await bothListening();
    for (const s of [S2, S3]) { A.enqueue(s); await tick(3000); }
    A.toggle(); await tick(3000); A.toggle(); await tick(3000); A.next(); await tick(3000);
    const b = listen(B);
    fireEvent.click(A.unqueue(S3)); await tick(1000);
    expect(b).toHaveLength(1);
    expect(b[0]).toMatch(by('removed Song 3 from the queue'));
  });

  it('coming back after a while brings the song up to date without old news', async () => {
    const { A, B } = await bothListening();
    B.disconnect(); await tick(500);
    A.pick(S2); await tick(60000);
    const b = listen(B); B.reconnect(); await tick(3000);
    expect(B.song()).toBe(S2.id);
    expect(b).toEqual([]);
  });

  it('joining a room where the partner has just started a song is not news either', async () => {
    startWorld(); const A = await join('A'); await tick(500); await A.search(); A.pick(S1); await tick(500);
    const B = await join('B'); const b = listen(B); await tick(4000);
    expect(b).toEqual([]);
    A.pick(S2); await tick(3000);
    expect(b).toHaveLength(1);
  });

  it('a song this device does not know gets its real title from the player', async () => {
    startWorld(); const B = await join('B', { net: { titles: true } }); await tick(500);
    const A = await join('A'); await tick(500); await A.search(); const b = listen(B);
    A.pick(S5); await tick(3000);
    expect(b).toHaveLength(1);
    expect(b[0]).toMatch(by('changed the song'));
    expect([B.title(), B.song()]).toEqual(['Song 5', S5.id]);
    expect(B.loads()).toBe(1); // the title does not restart the song
    A.toggle(); await tick(1000); A.toggle(); await tick(2000);
    expect(B.title()).toBe('Song 5');
  });

  it('an account that signs in next on this device is told nothing about the room', async () => {
    const { A, B } = await bothListening();
    B.signIn('3b1d6f0e-7a2c-4c55-9a51-2f0f4b7d9e10'); await tick(1000);
    const b = listen(B);
    A.pick(S2); await tick(500); A.enqueue(S3); await tick(500); A.toggle(); await tick(3000);
    expect(b).toEqual([]);
    expect(B.text()).not.toMatch(/is here|is away|In the room/);
  });
});

describe('the connection', () => {
  it('says offline, then reconnecting, then connected, and never that the partner is here meanwhile', async () => {
    const { B } = await bothListening();
    setOnline(false); B.disconnect(); await tick(100);
    expect(B.status()).toBe('You are offline');
    setOnline(true); await tick(100);
    expect(B.status()).toBe('Reconnecting to your room...');
    expect(B.home().querySelector('.home-greeting p').textContent).not.toContain('together right now');
    const loads = B.loads(); B.reconnect(); await tick(3000);
    expect(B.status()).toMatch(/connected · .* is here$/);
    expect(B.loads()).toBe(loads); // the song was not restarted
  });

  it('the queue says connecting at first, and reconnecting only once there was a queue', async () => {
    startWorld(); const A = await join('A', { net: { readMs: 1500 } }); await tick(100);
    expect(A.openQueue().textContent).toContain('Connecting to your room');
    await tick(6000);
    expect(A.openQueue().textContent).toContain('Nothing queued');
    A.disconnect(); await tick(100);
    expect(A.openQueue().textContent).toContain('Reconnecting to your room');
  });

  it('a song played while disconnected is said to be only here, and the room wins afterwards', async () => {
    const { A, B, server } = await bothListening();
    B.disconnect(); await tick(3000); const b = listen(B);
    B.pick(S3); await tick(3000);
    expect(b).toEqual(['Not connected to your room. This plays only on your device until it is back.']);
    expect([A.song(), server.commands.length]).toEqual([S1.id, 1]);
    B.reconnect(); await tick(3000);
    expect(B.song()).toBe(S1.id);
  });

  it('a slow add says that it is still being added, and claims nothing before the server has answered', async () => {
    const { A, B } = await bothListening({ netA: { answerDelays: [40, 2500] } }); const a = listen(A);
    A.enqueue(S2); await tick(1000);
    expect(a).toEqual(['Adding to the shared queue...']);
    await tick(3000);
    expect(a).toEqual(['Adding to the shared queue...', 'Added to the shared queue']);
    await tick(2500); A.enqueue(S3); await tick(500);
    expect(a.slice(2)).toEqual(['Added to the shared queue']);
    expect(B.songs()).toEqual(['Song 2', 'Song 3']);
  });

  it('switching to Personal and back shows no old news, and the room again', async () => {
    const { A, B } = await bothListening();
    await personal(B); A.pick(S2); await tick(3000); A.enqueue(S3); await tick(500);
    const b = listen(B); await together(B); await tick(2000);
    expect(b).toEqual(['Together Mode enabled']);
    expect([B.song(), B.songs()]).toEqual([S2.id, ['Song 3']]);
    expect(getWorld().server.row.command_by).toBe(OWNER);
  });
});
