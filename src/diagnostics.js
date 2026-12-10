const MAX_EVENTS = 1500;
const SENSITIVE_KEY = /(?:password|token|secret|authorization|cookie|email|phone|user.?id|access.?key|api.?key|session)/i;

export function detectBrowser(ua = '', globals = {}) {
  const value = String(ua);
  const browser = globals.brave || /Brave/i.test(value) ? 'Brave'
    : /Edg\//.test(value) ? 'Edge'
    : /Firefox\//.test(value) ? 'Firefox'
    : /CriOS\//.test(value) ? 'Chrome iOS'
    : /FxiOS\//.test(value) ? 'Firefox iOS'
    : /Chrome\//.test(value) ? 'Chrome'
    : /Safari\//.test(value) ? 'Safari' : 'unknown';
  const platform = /iPhone|iPad|iPod/.test(value) ? 'iOS'
    : /Android/.test(value) ? 'Android'
    : /Windows/.test(value) ? 'Windows'
    : /Macintosh|Mac OS/.test(value) ? 'macOS'
    : /Linux/.test(value) ? 'Linux' : 'unknown';
  return { browser, platform };
}

function cleanString(value) {
  return String(value).slice(0, 500)
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted-email]')
    .replace(/Bearer\s+[A-Za-z0-9._~+\/-]+=*/gi, 'Bearer [redacted]')
    .replace(/([?&](?:token|key|secret|code|auth|password)=)[^&#\s]*/gi, '$1[redacted]');
}

export function sanitizeDiagnosticData(value, depth = 0) {
  if (depth > 5) return '[depth-limited]';
  if (value == null || typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value === 'string') return cleanString(value);
  if (Array.isArray(value)) return value.slice(0, 30).map(item => sanitizeDiagnosticData(item, depth + 1));
  if (typeof value !== 'object') return undefined;
  const safe = {};
  for (const [key, item] of Object.entries(value).slice(0, 50)) {
    if (SENSITIVE_KEY.test(key) || ['target', 'currentTarget', 'srcElement'].includes(key)) continue;
    safe[key] = sanitizeDiagnosticData(item, depth + 1);
  }
  return safe;
}

export function createDiagnostics(options = {}) {
  const now = options.now || (() => Date.now());
  const maxEvents = Math.max(50, Math.min(5000, Number(options.maxEvents) || MAX_EVENTS));
  const startedAt = now();
  const sessionId = options.sessionId || `pwqa-${startedAt.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const events = [];
  let sequence = 0;
  let destroyed = false;
  const record = (category, name, details = {}) => {
    if (destroyed) return null;
    const event = {
      seq: ++sequence, at: new Date(now()).toISOString(),
      elapsedMs: Math.max(0, now() - startedAt),
      category: String(category).slice(0, 40), name: String(name).slice(0, 80),
      details: sanitizeDiagnosticData(details) || {},
    };
    events.push(event);
    if (events.length > maxEvents) events.splice(0, events.length - maxEvents);
    return event;
  };
  record('session', 'started', options.environment || {});
  return {
    sessionId, record,
    getEvents: () => events.map(event => ({ ...event, details: { ...event.details } })),
    exportReport(extra = {}) {
      return {
        schemaVersion: 1, product: 'PurpleWave', sessionId,
        generatedAt: new Date(now()).toISOString(),
        environment: sanitizeDiagnosticData(options.environment || {}),
        summary: { eventCount: events.length, droppedOldestEvents: Math.max(0, sequence - events.length) },
        extra: sanitizeDiagnosticData(extra) || {},
        events: events.map(event => ({ ...event, details: { ...event.details } })),
      };
    },
    destroy() { destroyed = true; },
  };
}
