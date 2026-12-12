import test from 'node:test';
import assert from 'node:assert/strict';
import { createDiagnostics, createPointerDiagnostics, detectBrowser, installBrowserDiagnostics, sanitizeDiagnosticData, shouldEnableDiagnostics } from './diagnostics.js';

test('detects Brave before Chromium and identifies mobile platforms', () => {
  assert.deepEqual(detectBrowser('Mozilla/5.0 Chrome/130.0 Safari/537.36', { brave: true }), { browser: 'Brave', platform: 'unknown' });
  assert.deepEqual(detectBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) AppleWebKit/605.1.15 Version/18.0 Mobile Safari/604.1'), { browser: 'Safari', platform: 'iOS' });
  assert.deepEqual(detectBrowser('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15', { maxTouchPoints: 5 }), { browser: 'Safari', platform: 'iOS' });
  assert.deepEqual(detectBrowser('Mozilla/5.0 (Linux; Android 15) Chrome/130.0 Mobile Safari/537.36'), { browser: 'Chrome', platform: 'Android' });
});

test('enables previews by default, keeps production off, and requires local opt-in', () => {
  assert.equal(shouldEnableDiagnostics({ isProduction: true, hostname: 'purplewave-music-player-git-fix-localhost.vercel.app' }), true);
  assert.equal(shouldEnableDiagnostics({ isProduction: true, hostname: 'purplewave-music-player.vercel.app' }), false);
  assert.equal(shouldEnableDiagnostics({ isProduction: true, hostname: 'purplewave.example.com', search: '?pwDiagnostics=1' }), false);
  assert.equal(shouldEnableDiagnostics({ isProduction: false, hostname: 'localhost' }), false);
  assert.equal(shouldEnableDiagnostics({ isProduction: false, hostname: 'localhost', localOptIn: true }), true);
  assert.equal(shouldEnableDiagnostics({ isProduction: true, hostname: 'preview.vercel.app', search: '?other=1&pwDiagnostics=0' }), false);
});

test('sanitizes secrets, form values, nested objects and limits depth', () => {
  const clean = sanitizeDiagnosticData({ email: 'private@example.com', password: 'fake-password', token: 'fake-token', formValue: 'fake-input', requestHeaders: { authorization: 'Bearer fake-token' }, trackId: 'yt123', nested: { session: { access_token: 'fake-token' }, ok: true } });
  assert.deepEqual(clean, { trackId: 'yt123', nested: { ok: true } });
});

test('redacts emails, phones, bearer/JWT/API credentials and URL query, fragment and userinfo', () => {
  const clean = sanitizeDiagnosticData({ message: 'failed for private@example.com +1 (415) 555-0199 Bearer fake.bearer.token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlIn0.fake-signature https://qa-user:fake-pass@example.test/api/12345678-1234-1234-1234-123456789012?access_token=fake-token#refresh_token=fake-refresh AIzaSyFakeApiKeyValue1234567890' });
  assert.equal(clean.message.includes('private@example.com'), false);
  assert.equal(clean.message.includes('415'), false);
  assert.equal(clean.message.includes('fake.bearer.token'), false);
  assert.equal(clean.message.includes('eyJhbGci'), false);
  assert.equal(clean.message.includes('fake-pass'), false);
  assert.equal(clean.message.includes('fake-token'), false);
  assert.equal(clean.message.includes('fake-refresh'), false);
  assert.equal(clean.message.includes('12345678-1234-1234-1234-123456789012'), false);
  assert.equal(clean.message.includes('AIzaSyFakeApiKeyValue'), false);
  assert.equal(clean.message.includes('qa-user'), false);
});

test('sanitizes environment, event and export context before producing a report', () => {
  const logger = createDiagnostics({ sessionId: 'qa-safe', environment: { accountEmail: 'private@example.com', browser: 'Brave' } });
  logger.record('runtime', 'error', { message: 'Bearer fake.access.token https://example.test/path?token=fake-query' });
  const reportText = JSON.stringify(logger.exportReport({ refreshToken: 'fake-refresh', mode: 'together' }));
  for (const privateValue of ['private@example.com', 'fake.access.token', 'fake-query', 'fake-refresh']) {
    assert.equal(reportText.includes(privateValue), false);
  }
  assert.equal(reportText.includes('Brave'), true);
  assert.equal(reportText.includes('together'), true);
});

test('keeps bounded ordered events and exports a stable report', () => {
  let time = 1000;
  const logger = createDiagnostics({ now: () => time++, maxEvents: 50, sessionId: 'qa-test' });
  for (let i = 0; i < 60; i++) logger.record('test', 'event', { index: i });
  const report = logger.exportReport();
  assert.equal(report.schemaVersion, 2);
  assert.equal(report.sessionId, 'qa-test');
  assert.match(report.clientId, /^pwclient-/);
  assert.equal(report.events.length, 50);
  assert.match(report.timeline, /\[12\].*test\/event/);
  assert.equal(report.events[0].details.index, 10);
  assert.equal(report.summary.droppedOldestEvents, 11);
});

test('bounds total retained event size as well as event count', () => {
  let time = 2000;
  const logger = createDiagnostics({ now: () => time++, maxEvents: 1000, maxEventBytes: 16 * 1024, sessionId: 'size-test' });
  for (let i = 0; i < 100; i++) logger.record('network', 'failed', { message: `failure-${i}-${'x'.repeat(500)}` });
  const report = logger.exportReport();
  assert.ok(report.events.length > 0);
  assert.ok(report.events.length < 100);
  assert.ok(report.summary.approximateEventBytes <= 16 * 1024);
  assert.ok(report.summary.droppedOldestEvents > 0);
  assert.ok(report.events.every(event => event.details.message.length <= 300));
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
  pointer.move({ pointerId: 1, clientX: 9, clientY: 9 });
  assert.equal(logger.getEvents().filter(e => e.category === 'pointer').length, 3);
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

test('form-data redaction matches whole key words, not the substring "form"', () => {
  const clean = sanitizeDiagnosticData({
    platform: 'iOS', formFactor: 'tablet', performanceMs: 12, transform: 'none', information: 'kept',
    form: { email: 'a@b.co' }, formData: 'x', form_data: 'x', 'form-values': 'x', formValue: 'x', formFields: ['x'],
    loginForm: { password: 'x' }, signup_form: 'x', forms: ['x'], FormInput: 'x',
    password: 'x', apiKey: 'x', accessToken: 'x', authorization: 'x', cookie: 'x', userId: 'x',
  });
  assert.deepEqual(clean, { platform: 'iOS', formFactor: 'tablet', performanceMs: 12, transform: 'none', information: 'kept' });
});

test('export keeps platform in the environment while still redacting nested credentials', () => {
  const diagnostics = createDiagnostics({ now: () => 0, environment: { browser: 'Safari', platform: 'iOS', formFactor: 'phone', session: { token: 'x' } } });
  const report = diagnostics.exportReport({ formData: { password: 'x' }, platform: 'iOS', note: 'contact a@b.co Bearer abc.def' });
  assert.deepEqual(report.environment, { browser: 'Safari', platform: 'iOS', formFactor: 'phone' });
  assert.deepEqual(report.extra, { platform: 'iOS', note: 'contact [redacted-email] Bearer [redacted]' });
  assert.equal(report.events[0].details.platform, 'iOS');
  assert.equal(JSON.stringify(report).includes('"x"'), false);
});
