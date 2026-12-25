import { cleanup, act, fireEvent } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadApps, startWorld, join, bothListening, tick, gap, getWorld, SONGS, OWNER, PARTNER, ROOM } from './twoDeviceHarness.jsx';

// Phase 6: Together Mode between two simulated devices (see twoDeviceHarness.jsx).
vi.stubEnv('VITE_SUPABASE_URL', 'https://txoezowtmrhrltnkzpsw.supabase.co');
vi.stubEnv('VITE_YOUTUBE_API_KEY', 'test-key');
const [S1, S2, S3, S4] = SONGS;

beforeAll(loadApps);
afterEach(() => { cleanup(); localStorage.clear(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); delete window.YT; });

const agree = (A, B, server) => {
  expect(A.song()).toBe(server.row.current_video_id);
  expect(B.song()).toBe(server.row.current_video_id);
  expect(A.playing()).toBe(server.row.is_playing);
  expect(B.playing()).toBe(server.row.is_playing);
  expect(gap()).toBeLessThan(2);
};

describe('joining', () => {
  it('a late joiner gets the song and position, and the other device is not touched', async () => {
    const { A, B, server } = await bothListening();
    agree(A, B, server);
    expect(gap()).toBeLessThan(1.5);
    expect(A.loads()).toBe(1);
    expect(A.seeks()).toBe(0);
    expect(server.commands).toHaveLength(1);
  });

  it('starts at the right place when the YouTube player becomes ready long after the room answered', async () => {
    const { A, B, server } = await bothListening({ netB: { playerReadyMs: 5000 } });
    await tick(6000);
    agree(A, B, server);
  });

  for (const [clockAheadMs, text] of [[8000, 'behind'], [-8000, 'ahead of']]) {
    it(`a rejoining device whose clock is 8 seconds ${text} the server starts at the right place`, async () => {
      const { A, B, server } = await bothListening({ clockAheadMs });
      B.close(); await tick(20000);
      const back = await join('B'); await tick(3000);
      agree(A, back, server);
      expect(back.loads()).toBe(1);
      expect(back.seeks()).toBe(0); // right from the start, not corrected afterwards
    });
  }

  // Phase 15. After a refresh the saved song starts to load where it was before, behind the room by as long as
  // the refresh took. Under 2 s that was left alone, and with the loading time on top it was then corrected
  // with an audible seek. The clocks have nothing to do with it.
  for (const [away, clockAheadMs] of [[600, 0], [900, 0], [1200, 0], [1500, 0], [1200, 8000], [1200, -8000]]) {
    it(`a refresh that takes ${away} ms, with the player ready before the room answers, needs no seek (server clock ${clockAheadMs / 1000} s ahead)`, async () => {
      const { A, B, server } = await bothListening({ clockAheadMs });
      const touched = A.player.log.length;
      B.close(); await tick(away);
      const back = await join('B', { net: { readMs: 150, loadMs: 800 } }); await tick(6000);
      expect(back.player.log[0][0]).toBe('load'); // it did start before the room answered
      expect(back.seeks()).toBe(0);
      expect(gap()).toBeLessThan(1.5);
      agree(A, back, server);
      expect(A.player.log.length).toBe(touched);
    });
  }

  it('a room lookup answered late does not replace a newer command', async () => {
    const { A, B, server } = await bothListening();
    B.net.readDelays.push(900); // B reconnects and its lookup is slow
    B.reconnect();
    await tick(50);
    await A.search(); A.pick(S2);
    await tick(2500);
    expect(B.song()).toBe(S2.id);
    agree(A, B, server);
  });
});

describe('play and pause', () => {
  it('work in both directions', async () => {
    const { A, B, server } = await bothListening();
    A.toggle(); await tick(500);
    expect(B.playing()).toBe(false); agree(A, B, server); expect(gap()).toBeLessThan(0.5);
    B.toggle(); await tick(1000);
    expect(A.playing()).toBe(true); agree(A, B, server);
    B.toggle(); await tick(500);
    expect(A.playing()).toBe(false); agree(A, B, server);
  });

  it('resuming does not make the partner seek over a tiny difference', async () => {
    const { A, B, server } = await bothListening();
    A.toggle(); await tick(1000);
    const seeks = B.seeks();
    A.toggle(); await tick(1500);
    agree(A, B, server);
    expect(B.seeks()).toBe(seeks);
  });

  it('the same event delivered three times acts once', async () => {
    const { A, B, server } = await bothListening();
    B.net.hold = true;
    A.toggle(); await tick(300);
    const before = B.player.log.length;
    const [event] = B.inbox;
    B.release(); await tick(500);
    const once = B.player.log.length;
    expect(once).toBeGreaterThan(before);
    B.deliver(event); B.deliver(event); await tick(500);
    expect(B.player.log.length).toBe(once);
    agree(A, B, server);
  });

  it('simultaneous play and pause end the same on both devices, whichever the server took last', async () => {
    for (const order of [[20, 200], [200, 20]]) {
      const { A, B, server } = await bothListening();
      A.net.requestDelays.push(order[0]); A.net.answerDelays.push(400);
      B.net.requestDelays.push(order[1]); B.net.answerDelays.push(400);
      A.toggle(); // pause
      B.seek(90); // still playing on B
      await tick(3000);
      agree(A, B, server);
      cleanup(); localStorage.clear(); vi.useRealTimers();
    }
  });

  it("a partner command that arrives while this device's newer one is being sent does not undo it", async () => {
    const { A, B, server } = await bothListening();
    A.net.requestDelays.push(400); // A pauses, but its request is slow
    A.toggle();
    await tick(20);
    B.seek(120); // reaches the server first
    await tick(3000);
    expect(server.row.is_playing).toBe(false);
    agree(A, B, server);
  });
});

describe('seeking', () => {
  it('works in both directions while the other is playing, with one command per seek', async () => {
    const { A, B, server } = await bothListening();
    const sent = server.commands.length;
    A.seek(100); await tick(3000);
    expect(B.position()).toBeGreaterThan(101); agree(A, B, server);
    B.seek(40); await tick(3000);
    expect(A.position()).toBeLessThan(45); agree(A, B, server);
    await tick(20000);
    expect(server.commands.length).toBe(sent + 2); // no seek/publish loop
  });

  it('an older seek delivered after a newer one is ignored', async () => {
    const { A, B, server } = await bothListening();
    B.net.hold = true;
    A.seek(60); await tick(200); A.seek(150); await tick(200);
    B.release([1, 0]);
    await tick(1500);
    expect(B.position()).toBeGreaterThan(149);
    agree(A, B, server);
  });

  it('two quick seeks keep their order even when the first request is slower', async () => {
    const { A, B, server } = await bothListening();
    A.net.requestDelays.push(500, 20);
    A.seek(60); await tick(50); A.seek(150);
    await tick(4000);
    expect(server.row.playback_position).toBeGreaterThanOrEqual(150);
    agree(A, B, server);
  });
});

describe('track and queue', () => {
  it('song changes work in both directions', async () => {
    const { A, B, server } = await bothListening();
    B.pick(S2); await tick(2500);
    expect(A.song()).toBe(S2.id); agree(A, B, server);
    A.pick(S3); await tick(2500);
    expect(B.song()).toBe(S3.id); agree(A, B, server);
  });

  it('simultaneous song changes end on one song', async () => {
    for (const delays of [[20, 300], [300, 20]]) {
      const { A, B, server } = await bothListening();
      A.net.requestDelays.push(delays[0]); B.net.requestDelays.push(delays[1]);
      A.pick(S2); B.pick(S3);
      await tick(4000);
      agree(A, B, server);
      cleanup(); localStorage.clear(); vi.useRealTimers();
    }
  });

  it('rapid song changes sent out of order do not restore an older song', async () => {
    const { A, B, server } = await bothListening();
    A.net.requestDelays.push(600, 300, 10);
    A.pick(S2); await tick(30); A.pick(S3); await tick(30); A.pick(S4);
    await tick(5000);
    expect(server.row.current_video_id).toBe(S4.id);
    agree(A, B, server);
  });

  it('the end of a song moves both devices on once', async () => {
    const { A, B, server } = await bothListening();
    A.enqueue(S2);
    A.seek(190); await tick(15000);
    expect(server.commands.filter(c => c.command_type === 'track').map(c => c.current_video_id)).toEqual([S1.id, S2.id]);
    agree(A, B, server);
  });

  it("a late answer to this device's older command does not hand it the queue again", async () => {
    const { A, B, server } = await bothListening();
    A.net.answerDelays.push(1500);
    A.seek(180); await tick(100);
    B.seek(188); // newer: B now moves the queue on
    await tick(20000);
    const tracks = server.commands.filter(c => c.command_type === 'track');
    expect(tracks).toHaveLength(2); // Song 1, then exactly one next song
    expect(tracks[1].command_by).toBe(PARTNER);
    agree(A, B, server);
  });

  it('the music goes on when the device that moves the queue has left', async () => {
    const { A, B, server } = await bothListening();
    A.seek(185); await tick(1000);
    A.close();
    await tick(30000);
    expect(server.row.current_video_id).not.toBe(S1.id);
    expect(server.row.command_by).toBe(PARTNER);
    expect(B.playing()).toBe(true);
  });

  it('a slow search for the next song does not replace a song the partner picked meanwhile', async () => {
    const { A, B, server } = await bothListening();
    A.pick(S1); await tick(1000);
    B.pick(S2); await tick(1500);
    A.toggle(); await tick(300); A.toggle(); await tick(1500); // A controls the room, song is B's
    A.seek(195); await tick(12000);
    expect(server.commands.filter(c => c.command_type === 'track')).toHaveLength(4);
    agree(A, B, server);
  });

  it("the queue is still there after a refresh, and the room is unchanged", async () => {
    const { A, B, server } = await bothListening();
    B.enqueue(S3); B.enqueue(S4);
    await tick(2500);
    B.close(); await tick(500);
    const back = await join('B');
    await tick(3000);
    expect(server.commands).toHaveLength(1);
    agree(A, back, server);
    back.next(); await tick(2000);
    expect(server.row.current_video_id).toBe(S3.id);
    agree(A, back, server);
  });
});

describe('playback drift', () => {
  it('a device that stalled for 6 seconds catches up with one seek, and the other is left alone', async () => {
    const { A, B, server } = await bothListening();
    const [a, b] = [A.seeks(), B.seeks()];
    act(() => B.player.stall(6000)); await tick(6100);
    expect(gap()).toBeGreaterThan(5);
    await tick(20000);
    expect(gap()).toBeLessThan(1.5);
    expect(B.seeks()).toBe(b + 1);
    expect(A.seeks()).toBe(a);
    expect(server.commands).toHaveLength(1);
  });

  it('a one second difference is left alone', async () => {
    const { A, B } = await bothListening();
    const seeks = A.seeks() + B.seeks();
    act(() => B.player.stall(900)); await tick(30000);
    expect(A.seeks() + B.seeks()).toBe(seeks);
  });

  it('a device whose every seek is slow is not interrupted over and over', async () => {
    const { B } = await bothListening({ netB: { loadMs: 4000, seekMs: 4000 } });
    const seeks = B.seeks();
    await tick(120000);
    expect(B.seeks() - seeks).toBeLessThanOrEqual(4);
  });

  it('a partner command that arrives while the song is buffering does not load the video again', async () => {
    const { A, B, server } = await bothListening();
    const [loads, cues] = [B.loads(), B.player.log.filter(([k]) => k === 'cue').length];
    act(() => B.player.stall(3000)); await tick(200);
    A.toggle(); await tick(4000);
    expect(B.player.log.filter(([k]) => k === 'cue')).toHaveLength(cues);
    agree(A, B, server); expect(gap()).toBeLessThan(0.5);
    A.toggle(); await tick(1500);
    act(() => B.player.stall(3000)); await tick(200);
    A.seek(90); await tick(4000);
    expect(B.loads()).toBe(loads);
    agree(A, B, server);
  });

  it('never moves the player while the seek slider is held', async () => {
    const { B } = await bothListening();
    fireEvent.pointerDown(B.slider()); fireEvent.change(B.slider(), { target: { value: '80' } });
    const seeks = B.seeks();
    act(() => B.player.stall(6000)); await tick(15000);
    expect(B.seeks()).toBe(seeks);
    expect(B.slider().value).toBe('80');
  });
});

describe('a slider press while the room changes', () => {
  it('is not a seek in the song the partner has just started', async () => {
    const { A, B, server } = await bothListening();
    fireEvent.pointerDown(B.slider()); fireEvent.change(B.slider(), { target: { value: '80' } });
    A.pick(S2); await tick(2000);
    fireEvent.pointerUp(B.slider()); await tick(1000);
    expect(server.commands.at(-1).command_type).toBe('track');
    agree(A, B, server);
  });
});

describe('network recovery', () => {
  for (const [who, other] of [['A', 'B'], ['B', 'A']]) {
    it(`${who} loses its connection, misses a song change, and gets the latest state back`, async () => {
      const { A, B, server } = await bothListening();
      const d = getWorld().devices; const player = d[other].player;
      d[who].disconnect(); await tick(1000);
      expect(d[who].status()).toMatch(/failed|Reconnecting|Checking/);
      d[other].pick(S2); await tick(3000);
      const log = player.log.length;
      d[who].reconnect(); await tick(3000);
      expect(d[who].status()).toMatch(/^Together room connected/);
      expect(player.log.length).toBe(log);
      agree(A, B, server);
    });

    it(`${who} pauses while offline and returns to the room state on reconnect`, async () => {
      const { A, B, server } = await bothListening();
      const d = getWorld().devices;
      d[who].disconnect(); await tick(500);
      d[who].toggle(); await tick(3000);
      d[who].reconnect(); await tick(3000);
      expect(server.row.is_playing).toBe(true);
      agree(A, B, server);
    });
  }

  it('both disconnect and reconnect', async () => {
    const { A, B, server } = await bothListening();
    A.disconnect(); B.disconnect(); await tick(8000);
    B.reconnect(); await tick(700); A.reconnect(); await tick(3000);
    expect(server.commands).toHaveLength(1);
    agree(A, B, server);
  });

  it('a command the server never got does not leave the two devices on different songs', async () => {
    const { A, B, server } = await bothListening();
    A.net.failNext = true;
    A.pick(S2); await tick(300);
    expect(A.text()).toContain('Could not sync with your room partner');
    await tick(4000);
    agree(A, B, server);
  });

  it('a lost message is recovered without another command', async () => {
    const { A, B, server } = await bothListening();
    B.net.drop = true;
    A.pick(S2); await tick(500);
    B.net.drop = false;
    await tick(20000);
    agree(A, B, server);
  });

  it('old events still in flight after a reconnect change nothing', async () => {
    const { A, B, server } = await bothListening();
    B.net.hold = true;
    A.seek(30); await tick(200); A.pick(S2); await tick(200);
    const old = [...B.inbox]; B.inbox = [];
    B.disconnect(); await tick(500);
    A.pick(S3); await tick(1500);
    B.net.hold = false;
    B.reconnect(); await tick(2500);
    const log = B.player.log.length;
    old.forEach(r => B.deliver(r)); await tick(1000);
    expect(B.player.log.length).toBe(log);
    agree(A, B, server);
  });

  it('a refresh, and leaving then rejoining, bring back the room without touching the partner', async () => {
    const { A, B, server } = await bothListening();
    const log = A.player.log.length;
    B.close(); await tick(300);
    let back = await join('B'); await tick(3000);
    agree(A, back, server);
    back.close(); await tick(20000);
    back = await join('B'); await tick(3000);
    agree(A, back, server);
    expect(A.player.log.length).toBe(log);
    expect(server.commands).toHaveLength(1);
  });

  it('a player the browser paused in a hidden tab resumes at the room position when shown again', async () => {
    const { A, B, server } = await bothListening();
    const show = value => { Object.defineProperty(document, 'visibilityState', { configurable: true, value }); act(() => { document.dispatchEvent(new Event('visibilitychange')); }); };
    try {
      show('hidden');
      act(() => B.player.pauseVideo()); // the browser's doing: no command
      await tick(10000);
      show('visible');
      await tick(4000);
      agree(A, B, server);
      expect(server.commands).toHaveLength(1);
    } finally { delete document.visibilityState; }
  });

  it('a channel the server closed is opened again', async () => {
    const { A, B, server } = await bothListening();
    act(() => { const closed = B.statuses; B.net.live = false; closed('CLOSED'); });
    expect(B.status()).toBe('Reconnecting to your room...');
    A.pick(S2); await tick(9000);
    expect(B.status()).toMatch(/^Together room connected/);
    agree(A, B, server);
  });

  it('a song that ended while both were offline is followed by one next song', async () => {
    const { A, B, server } = await bothListening();
    A.seek(190); await tick(1000);
    A.disconnect(); B.disconnect(); await tick(20000);
    expect(server.row.current_video_id).toBe(S1.id);
    A.reconnect(); B.reconnect(); await tick(12000);
    expect(server.commands.filter(c => c.command_type === 'track')).toHaveLength(2);
    agree(A, B, server);
  });

  it('shows the room as disconnected as soon as the browser goes offline', async () => {
    const { B } = await bothListening();
    act(() => { window.dispatchEvent(new Event('offline')); });
    expect(B.status()).toBe('You are offline');
    act(() => { window.dispatchEvent(new Event('online')); });
    await tick(500);
    expect(B.status()).toMatch(/^Together room connected/);
  });

  it('leaving Personal Mode takes the newest room state even if the first lookup is slow', async () => {
    const { A, B, server } = await bothListening();
    fireEvent.click([...B.container.querySelectorAll('button')].find(b => /settings/i.test(b.textContent + (b.getAttribute('aria-label') || ''))));
    await tick(50);
    await B.mode_('Personal'); await tick(500);
    B.net.readDelays.push(1500);
    await B.mode_('Together'); await tick(300);
    A.pick(S2); await tick(5000);
    expect(server.row.current_video_id).toBe(S2.id);
    agree(A, B, server);
  });
});

describe('room access', () => {
  const OUTSIDER = '3b1d6f0e-7a2c-4c55-9a51-2f0f4b7d9e10';
  it('a signed-in account outside the room neither subscribes nor publishes, even after a reconnect', async () => {
    startWorld({ room: { current_video_id: S1.id, is_playing: true, command_seq: 4 } });
    const X = await join('B', { userId: OUTSIDER });
    await tick(2000);
    await X.search(); X.pick(S2); await tick(1000);
    act(() => { window.dispatchEvent(new Event('online')); }); await tick(1000);
    expect(X.subscribed).toBeUndefined();
    expect(X.rpc).toHaveLength(0);
    expect(getWorld().server.commands).toHaveLength(0);
  });

  it('a signed-out visitor has no room at all', async () => {
    startWorld({ room: { current_video_id: S1.id, is_playing: true, command_seq: 4 } });
    const X = await join('B', { userId: null });
    await tick(2000);
    expect(X.subscribed).toBeUndefined();
    expect(X.rpc).toHaveLength(0);
  });

  it('listens to its own room only and ignores a row of another room or an unknown command', async () => {
    const { A, B, server } = await bothListening();
    expect(B.filter.filter).toBe(`id=eq.${ROOM}`);
    const log = B.player.log.length;
    const row = { ...server.row, command_seq: 99, command_id: 'x', current_video_id: S3.id, updated_at: new Date().toISOString() };
    B.deliver({ ...row, id: 'purplewave-testers' });
    B.deliver({ ...row, command_type: 'delete_everything' });
    await tick(1000);
    expect(B.player.log.length).toBe(log);
    A.pick(S2); await tick(2500);
    agree(A, B, server);
  });
});
