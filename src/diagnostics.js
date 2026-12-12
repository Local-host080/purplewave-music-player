const MAX_EVENTS = 1000;
const MAX_EVENT_BYTES = 256 * 1024;
const MAX_STRING_LENGTH = 300;
const MAX_OBJECT_NODES = 120;
const MAX_DEPTH = 4;
const SENSITIVE_KEY = /(?:password|token|secret|authorization|cookie|email|phone|user.?id|access.?key|api.?key|credential|headers?|query|body|payload|private|session)/i;
const FORM_DATA_WORDS = new Set(['data', 'value', 'values', 'field', 'fields', 'input', 'inputs', 'entries']);

// Form data is matched on whole key words (camelCase, snake_case, kebab-case), so
// `form`, `formData`, `formValue` and `loginForm` are dropped while unrelated keys
// that merely contain the letters (`platform`, `formFactor`) are kept.
function isFormDataKey(key) {
  const words = String(key).replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  return words.some((word, index) => word === 'formdata' || word === 'forms'
    || (word === 'form' && (index === words.length - 1 || FORM_DATA_WORDS.has(words[index + 1]))));
}

function createNonIdentifyingId(prefix) {
  try {
    const uuid = globalThis.crypto?.randomUUID?.();
    if (uuid) return `${prefix}-${uuid}`;
    const bytes = new Uint8Array(16);
    globalThis.crypto?.getRandomValues?.(bytes);
    if (bytes.some(Boolean)) return `${prefix}-${[...bytes].map(value => value.toString(16).padStart(2, '0')).join('')}`;
  } catch {}
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 14)}`;
}

export function detectBrowser(ua = '', globals = {}) {
  const value = String(ua);
  const isBrave = Boolean(globals.brave) || /Brave/i.test(value);
  let browser = 'unknown';
  if (isBrave) browser = 'Brave';
  else if (/Edg\//.test(value)) browser = 'Edge';
  else if (/Firefox\//.test(value)) browser = 'Firefox';
  else if (/CriOS\//.test(value)) browser = 'Chrome iOS';
  else if (/FxiOS\//.test(value)) browser = 'Firefox iOS';
  else if (/Chrome\//.test(value)) browser = 'Chrome';
  else if (/Safari\//.test(value)) browser = 'Safari';
  const isIPadOS = /Macintosh|Mac OS/.test(value) && Number(globals.maxTouchPoints) > 1;
  const platform = /iPhone|iPad|iPod/.test(value) || isIPadOS ? 'iOS'
    : /Android/.test(value) ? 'Android'
    : /Windows/.test(value) ? 'Windows'
    : /Macintosh|Mac OS/.test(value) ? 'macOS'
    : /Linux/.test(value) ? 'Linux' : 'unknown';
  return { browser, platform };
}

export function shouldEnableDiagnostics({ isProduction, hostname, search = '', localOptIn = false, productionHostname = 'purplewave-music-player.vercel.app' }) {
  if (new URLSearchParams(search).get('pwDiagnostics') === '0') return false;
  const host = String(hostname).toLowerCase();
  const isPreview = isProduction && /\.vercel\.app$/i.test(host) && host.includes('-git-') && host !== productionHostname.toLowerCase();
  return isPreview || (!isProduction && localOptIn);
}

function redactUrl(value) {
  try {
    const url = new URL(value);
    const path = url.pathname.replace(/\/(?:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[A-Za-z0-9_-]{32,})(?=\/|$)/gi, '/[redacted]');
    return `${url.origin}${path}${url.search ? '?[redacted]' : ''}${url.hash ? '#[redacted]' : ''}`;
  } catch {
    return value.split(/[?#]/, 1)[0] + '?[redacted]';
  }
}

function sanitizeString(value) {
  return String(value).slice(0, 4096)
    .replace(/\b(?:https?|wss?):\/\/[^\s"'<>]+/gi, redactUrl)
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted-email]')
    .replace(/(^|[^\w])((?:\+\d{1,3}[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4})(?=$|[^\w])/g, '$1[redacted-phone]')
    .replace(/Bearer\s+[A-Za-z0-9._~+\/-]+=*/gi, 'Bearer [redacted]')
    .replace(/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g, '[redacted-jwt]')
    .replace(/\b(?:AIza[0-9A-Za-z_-]{20,}|(?:sb_secret_|sk_live_|sk_test_|sk-proj-|gh[pousr]_|github_pat_|vercel_)[A-Za-z0-9_-]{12,})\b/gi, '[redacted-key]')
    .replace(/([?&#](?:access_token|refresh_token|token|key|secret|code|auth|password|email)=)[^&#\s]*/gi, '$1[redacted]')
    .slice(0, MAX_STRING_LENGTH);
}

function sanitizeValue(value, state, depth) {
  state.nodes += 1;
  if (state.nodes > MAX_OBJECT_NODES) return '[item-limit]';
  if (depth > MAX_DEPTH) return '[depth-limited]';
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string') return sanitizeString(value);
  if (Array.isArray(value)) return value.slice(0, 20).map(item => sanitizeValue(item, state, depth + 1));
  if (typeof value !== 'object') return undefined;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return undefined;
  const output = {};
  for (const [key, item] of Object.entries(value).slice(0, 30)) {
    if (SENSITIVE_KEY.test(key) || isFormDataKey(key)) continue;
    if (key === 'target' || key === 'currentTarget' || key === 'srcElement') continue;
    const clean = sanitizeValue(item, state, depth + 1);
    if (clean !== undefined) output[String(key).slice(0, 80)] = clean;
  }
  return output;
}

export function sanitizeDiagnosticData(value) {
  return sanitizeValue(value, { nodes: 0 }, 0);
}

export function createDiagnostics(options = {}) {
  const now = options.now || (() => Date.now());
  const monotonicNow = options.monotonicNow || (options.now ? now : () => globalThis.performance?.now?.() ?? now());
  const maxEvents = Math.max(20, Math.min(MAX_EVENTS, Number(options.maxEvents) || MAX_EVENTS));
  const maxEventBytes = Math.max(16 * 1024, Math.min(MAX_EVENT_BYTES, Number(options.maxEventBytes) || MAX_EVENT_BYTES));
  const events = [];
  const eventSizes = [];
  const sessionId = sanitizeString(options.sessionId || createNonIdentifyingId('pwqa')).slice(0, 120);
  const clientId = sanitizeString(options.clientId || createNonIdentifyingId('pwclient')).slice(0, 120);
  let sequence = 0;
  let eventBytes = 0;
  let destroyed = false;

  function record(category, name, details = {}) {
    if (destroyed) return null;
    const timestamp = now();
    const event = {
      seq: ++sequence,
      at: new Date(timestamp).toISOString(),
      elapsedMs: Math.max(0, monotonicNow() - startedAt),
      category: sanitizeString(category).slice(0, 40),
      name: sanitizeString(name).slice(0, 80),
      details: sanitizeDiagnosticData(details) || {},
    };
    events.push(event);
    const eventSize = JSON.stringify(event).length * 2;
    eventSizes.push(eventSize);
    eventBytes += eventSize;
    while (events.length > maxEvents || eventBytes > maxEventBytes) {
      events.shift();
      eventBytes -= eventSizes.shift();
    }
    const copy = () => JSON.parse(JSON.stringify(event));
    try { options.onEvent?.(copy()); } catch {}
    return copy();
  }

  const startedAt = monotonicNow();
  record('session', 'started', options.environment || {});
  return {
    sessionId,
    clientId,
    record,
    getEvents: () => JSON.parse(JSON.stringify(events)),
    exportReport(extra = {}) {
      return {
        schemaVersion: 2,
        product: 'PurpleWave',
        sessionId,
        clientId,
        generatedAt: new Date(now()).toISOString(),
        environment: sanitizeDiagnosticData(options.environment || {}),
        summary: { eventCount: events.length, droppedOldestEvents: Math.max(0, sequence - events.length), approximateEventBytes: eventBytes },
        extra: sanitizeDiagnosticData(extra) || {},
        timeline: events.map(event => `[${event.seq}] +${event.elapsedMs}ms ${event.at} ${event.category}/${event.name}${Object.keys(event.details).length ? ` ${JSON.stringify(event.details)}` : ''}`).join('\n'),
        events: JSON.parse(JSON.stringify(events)),
      };
    },
    destroy() { destroyed = true; },
  };
}

export function installBrowserDiagnostics(diagnostics, target = globalThis) {
  if (!diagnostics || !target?.addEventListener) return () => {};
  const onError = event => diagnostics.record('runtime', 'error', {
    message: event.message || 'Uncaught error',
    filename: event.filename ? String(event.filename).split('/').pop() : undefined,
    line: Number(event.lineno) || undefined,
    column: Number(event.colno) || undefined,
  });
  const onRejection = event => {
    const reason = event.reason;
    diagnostics.record('runtime', 'unhandled-rejection', {
      name: reason?.name || 'Error',
      message: reason?.message || String(reason || 'Unhandled rejection'),
    });
  };
  target.addEventListener('error', onError);
  target.addEventListener('unhandledrejection', onRejection);
  return () => {
    target.removeEventListener('error', onError);
    target.removeEventListener('unhandledrejection', onRejection);
  };
}

export function createPointerDiagnostics(diagnostics, options = {}) {
  const minIntervalMs = Math.max(50, Number(options.minIntervalMs) || 120);
  const now = options.now || (() => globalThis.performance?.now?.() ?? Date.now());
  let lastMoveAt = 0;
  let activePointerId = null;
  let active = false;
  return {
    start(event, context = {}) {
      if (active) return false;
      activePointerId = event.pointerId ?? null;
      active = true;
      diagnostics.record('pointer', 'down', {
        ...context, pointerId: activePointerId, pointerType: event.pointerType,
        x: Math.round(event.clientX || 0), y: Math.round(event.clientY || 0),
      });
      return true;
    },
    move(event, context = {}) {
      if (!active || (activePointerId !== null && event.pointerId !== activePointerId)) return;
      const currentTime = now();
      if (lastMoveAt && currentTime - lastMoveAt < minIntervalMs) return;
      lastMoveAt = currentTime;
      diagnostics.record('pointer', 'move', {
        ...context, pointerId: event.pointerId ?? null, x: Math.round(event.clientX || 0),
        y: Math.round(event.clientY || 0),
      });
    },
    end(event, outcome = 'up', context = {}) {
      if (!active || (activePointerId !== null && event.pointerId != null && event.pointerId !== activePointerId)) return;
      diagnostics.record('pointer', outcome, {
        ...context, pointerId: event.pointerId ?? activePointerId,
        x: Math.round(event.clientX || 0), y: Math.round(event.clientY || 0),
      });
      activePointerId = null;
      active = false;
      lastMoveAt = 0;
    },
  };
}

export function attachDiagnosticsDownload(diagnostics, button, getContext = () => ({})) {
  if (!button?.addEventListener) return () => {};
  const onClick = () => {
    const report = diagnostics.exportReport(getContext());
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `purplewave-diagnostics-${diagnostics.sessionId}.json`;
    anchor.hidden = true;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  button.addEventListener('click', onClick);
  return () => button.removeEventListener('click', onClick);
}
