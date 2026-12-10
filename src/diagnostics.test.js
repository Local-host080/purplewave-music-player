import { describe, expect, it } from 'vitest';
import { createDiagnostics, detectBrowser, sanitizeDiagnosticData } from './diagnostics.js';

describe('PurpleWave QA diagnostics', () => {
  it('detects Brave and mobile platforms', () => {
    expect(detectBrowser('Mozilla/5.0 Chrome/130.0 Safari/537.36', { brave: true }).browser).toBe('Brave');
    expect(detectBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Version/18.0 Mobile Safari/604.1').platform).toBe('iOS');
    expect(detectBrowser('Mozilla/5.0 (Linux; Android 15) Chrome/130.0 Mobile Safari/537.36').platform).toBe('Android');
  });

  it('redacts credentials and personal identifiers from nested data and strings', () => {
    const safe = sanitizeDiagnosticData({
      email: 'private@example.com',
      password: 'do-not-store',
      userId: 'private-id',
      details: { message: 'failed for private@example.com Bearer abc.def.ghi?token=secret' },
      trackId: 'yt-example',
    });
    expect(safe).toEqual({
      details: { message: 'failed for [redacted-email] Bearer [redacted]?token=[redacted]' },
      trackId: 'yt-example',
    });
  });

  it('bounds event history and exports a versioned report', () => {
    let time = 1000;
    const logger = createDiagnostics({ now: () => time++, maxEvents: 50, sessionId: 'qa-test' });
    for (let i = 0; i < 60; i += 1) logger.record('test', 'event', { index: i });
    const report = logger.exportReport();
    expect(report.schemaVersion).toBe(1);
    expect(report.sessionId).toBe('qa-test');
    expect(report.events).toHaveLength(50);
    expect(report.events[0].details.index).toBe(10);
    expect(report.summary.droppedOldestEvents).toBe(11);
    logger.destroy();
    expect(logger.record('test', 'after-destroy')).toBeNull();
  });
});
