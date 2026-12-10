import test from 'node:test';
import assert from 'node:assert/strict';
import { createDiagnostics, createPointerDiagnostics, detectBrowser, installBrowserDiagnostics, sanitizeDiagnosticData } from './diagnostics.js';

test('detects Brave before Chromium and identifies mobile platforms', () => {
  assert.deepEqual(detectBrowser('Mozilla/5.0 Chrome/130.0 Safari/537.36', { brave: true }), { browser: 'Brave', platform: 'unknown' });
  assert.deepEqual(detectBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) AppleWebKit/605.1.15 Version/18.0 Mobile Safari/604.1'), { browser: 'Safari', platform: 'iOS' });
  assert.deepEqual(detectBrowser('Mozilla/5.0 (Linux; Android 15) Chrome/130.0 Mobile Safari/537.36'), { browser: 'Chrome', platform: 'Android' });
});

test('sanitizes secrets, form values, nested objects and limits depth', () => {
  const clean = sanitizeDiagnosticData({ email: 'private@example.com', password: 'secret', token: 'abc', trackId: 'yt123', nested: { authorization: 'Bearer x', ok: true } });
  assert.deepEqual(clean, { trackId: 'yt123', nested: { ok: true } });
});

test('redacts sensitive patterns inside error strings', () => {
  const clean = sanitizeDiagnosticData({ message: 'failed for private@example.com Bearer abc.def.ghi?token=xyz' });
  assert.equal(clean.message.includes('private@example.com'), false);
  assert.equal(clean.message.includes('abc.def.ghi'), false);
  assert.equal(clean.message.includes('token=xyz'), false);
});

test('keeps bounded ordered events and exports a stable report', () => {
  let time = 1000;
  const logger = createDiagnostics({ now: () => time++, maxEvents: 50, sessionId: 'qa-test' });
  for (let i = 0; i < 60; i++) logger.record('test', 'event', { index: i });
  const report = logger.exportReport();
  assert.equal(report.schemaVersion, 1);
  assert.equal(report.sessionId, 'qa-test');
  assert.equal(report.events.length, 50);
  assert.equal(report.events[0].details.index, 10);
  assert.equal(report.summary.droppedOldestEvents, 11);
});

test('ignores moves from a second pointer and throttles pointer move volume', () => {
  const logger = createDiagnostics({ sessionId: 'pointer-test' });
  const pointer = createPointerDiagnostics(logger, { minIntervalMs: 120 });
  pointer.start({ pointerId: 1, pointerType: 'touch', clientX: 2, clientY: 3 });
  pointer.move({ pointerId: 2, clientX: 20, clientY: 30 });
  pointer.move({ pointerId: 1, clientX: 4, clientY: 5 });
  pointer.move({ pointerId: 1, clientX: 6, clientY: 7 });
  pointer.end({ pointerId: 1, clientX: 6, clientY: 7 }, 'up', { action: 'commit' });
  const names = logger.getEvents().filter(e => e.category === 'pointer').map(e => e.name);
  assert.deepEqual(names, ['down', 'move', 'up']);
});

test('runtime listeners record sanitized errors and are removed cleanly', () => {
  const listeners = new Map();
  const target = {
    addEventListener: (name, fn) => listeners.set(name, fn),
    removeEventListener: name => listeners.delete(name),
  };
  const logger = createDiagnostics({ sessionId: 'runtime-test' });
  const dispose = installBrowserDiagnostics(logger, target);
  listeners.get('error')({ message: 'boom', filename: 'https://example.test/app.js', lineno: 3, colno: 4 });
  listeners.get('unhandledrejection')({ reason: { name: 'TypeError', message: 'failed' } });
  assert.equal(logger.getEvents().filter(e => e.category === 'runtime').length, 2);
  dispose();
  assert.equal(listeners.size, 0);
});
