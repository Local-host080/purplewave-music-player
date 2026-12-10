const MAX_EVENTS = 1500;
const STORAGE_KEY = 'pw-preview-diagnostics-v1';
const SENSITIVE_KEY = /(?:password|token|secret|authorization|cookie|email|phone|user.?id|access.?key|api.?key|session)/i;
const SAFE_ERROR_FIELDS = new Set(['name', 'message', 'code']);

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
  const platform = /iPhone|iPad|iPod/.test(value) ? 'iOS'
    : /Android/.test(value) ? 'Android'
    : /Windows/.test(value) ? 'Windows'
    : /Macintosh|Mac OS/.test(value) ? 'macOS'
    : /Linux/.test(value) ? 'Linux' : 'unknown';
  return { browser, platform };
}

function sanitizeString(value) {
  return String(value).slice(0, 500)
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[redacted-email]')
    .replace(/Bearer\s+[A-Za-z0-9._~+\/-]+=*/gi, 'Bearer [redacted]')
    .replace(/([?&](?:token|key|secret|code|auth|password)=)[^&#\s]*/gi, '$1[redacted]');
}

export function sanitizeDiagnosticData(value, depth = 0) {
  if (depth > 5) return '[depth-limited]';
  if (value === null || typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value === 'string') return sanitizeString(value);
  if (Array.isArray(value)) return value.slice(0, 30).map(item => sanitizeDiagnosticData(item, depth + 1));
  if (typeof value !== 'object') return undefined;
  const output = {};
  for (const [key, item] of Object.entries(value).slice(0, 50)) {
    if (SENSITIVE_KEY.test(key)) continue;
    if (key === 'target' || key === 'currentTarget' || key === 'srcElement') continue;
    output[key] = sanitizeDiagnosticData(item, depth + 1);
  }
  return output;
}

export function createDiagnostics(options = {}) {
  const now = options.now || (() => Date.now());
  const maxEvents = Math.max(50, Math.min(5000, Number(options.maxEvents) || MAX_EVENTS));
  const events = [];
  const sessionId = options.sessionId || `pwqa-${now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  let sequence = 0;
  let destroyed = false;

  function record(category, name, details = {}) {
    if (destroyed) return null;
    const event = {
      seq: ++sequence,
      at: new Date(now()).toISOString(),
      elapsedMs: Math.max(0, now() - startedAt),
      category: String(category).slice(0, 40),
      name: String(name).slice(0, 80),
      details: sanitizeDiagnosticData(details) || {},
    };
    events.push(event);
    if (events.length > maxEvents) events.splice(0, events.length - maxEvents);
    try { options.onEvent?.(event); } catch {}
    return event;
  }

  const startedAt = now();
  record('session', 'started', options.environment || {});
  return {
    sessionId,
    record,
    getEvents: () => events.map(event => ({ ...event, details: { ...event.details } })),
    exportReport(extra = {}) {
      return {
        schemaVersion: 1,
        product: 'PurpleWave',
        sessionId,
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
  let lastMoveAt = 0;
  let activePointerId = null;
  return {
    start(event, context = {}) {
      activePointerId = event.pointerId ?? null;
      diagnostics.record('pointer', 'down', {
        pointerId: activePointerId, pointerType: event.pointerType,
        x: Math.round(event.clientX || 0), y: Math.round(event.clientY || 0), ...context,
      });
    },
    move(event, context = {}) {
      if (activePointerId !== null && event.pointerId !== activePointerId) return;
      const now = Date.now();
      if (now - lastMoveAt < minIntervalMs) return;
      lastMoveAt = now;
      diagnostics.record('pointer', 'move', {
        pointerId: event.pointerId ?? null, x: Math.round(event.clientX || 0),
        y: Math.round(event.clientY || 0), ...context,
      });
    },
    end(event, outcome = 'up', context = {}) {
      if (activePointerId !== null && event.pointerId != null && event.pointerId !== activePointerId) return;
      diagnostics.record('pointer', outcome, {
        pointerId: event.pointerId ?? activePointerId,
        x: Math.round(event.clientX || 0), y: Math.round(event.clientY || 0), ...context,
      });
      activePointerId = null;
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
