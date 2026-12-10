import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createDiagnostics, detectBrowser } from './diagnostics.js';

const enabled = import.meta.env.DEV ||
  (import.meta.env.PROD && /\.vercel\.app$/i.test(window.location.hostname) &&
   window.location.hostname !== 'purplewave-music-player.vercel.app');

function downloadReport(logger, environment) {
  const report = logger.exportReport(environment);
  const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `purplewave-qa-${logger.sessionId}.json`;
  anchor.click();
  URL.revokeObjectURL(url);
}

export default function DiagnosticsPanel() {
  const loggerRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState(0);
  const environment = useMemo(() => {
    if (!enabled) return null;
    const detected = detectBrowser(navigator.userAgent, navigator);
    return {
      browser: detected.browser,
      platform: detected.platform,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      screen: { width: window.screen?.width || 0, height: window.screen?.height || 0 },
      online: navigator.onLine,
      language: navigator.language,
      deployment: window.location.hostname.endsWith('.vercel.app') ? 'vercel-preview' : 'local',
    };
  }, []);

  useEffect(() => {
    if (!enabled || !environment) return undefined;
    const logger = createDiagnostics({ environment });
    loggerRef.current = logger;
    const record = (category, name, details) => {
      logger.record(category, name, details);
      setCount(logger.getEvents().length);
    };
    const onError = event => record('runtime', 'error', {
      message: event.message || 'Uncaught error',
      filename: event.filename ? event.filename.split('/').pop() : undefined,
      line: Number(event.lineno) || undefined,
    });
    const onRejection = event => record('runtime', 'unhandled-rejection', {
      name: event.reason?.name || 'Error',
      message: event.reason?.message || String(event.reason || 'Unhandled rejection'),
    });
    const onResize = () => record('viewport', 'resize', {
      width: window.innerWidth, height: window.innerHeight,
      orientation: screen.orientation?.type || 'unknown',
    });
    const onVisibility = () => record('runtime', 'visibility', { state: document.visibilityState });
    const onNetwork = () => record('network', navigator.onLine ? 'online' : 'offline');
    const onClick = event => {
      const button = event.target.closest?.('button');
      if (!button) return;
      const label = button.getAttribute('aria-label') || '';
      const controls = button.closest('.control-buttons, .expanded-controls');
      if (controls) {
        const index = [...controls.querySelectorAll('button')].indexOf(button);
        const names = ['shuffle', 'previous', 'play-pause', 'next', 'repeat'];
        record('playback', names[index] || 'player-control');
      } else if (button.closest('.youtube-player-panel')) {
        record('youtube-dock', label.toLowerCase().includes('hide') ? 'hide' : 'dock-control');
      } else if (/^(Together|Personal)$/i.test(button.textContent.trim())) {
        record('room', 'mode-change', { mode: button.textContent.trim().toLowerCase() });
      } else if (label.toLowerCase().includes('seek')) {
        record('playback', 'seek-control');
      }
    };
    const onPointerDown = event => {
      if (event.target.closest?.('.youtube-dock-handle')) {
        record('youtube-dock', 'drag-start', { pointerType: event.pointerType, x: Math.round(event.clientX), y: Math.round(event.clientY) });
      }
    };
    let lastPointerMoveAt = 0;
    const onPointerMove = event => {
      if (!document.querySelector('.youtube-player-panel.is-dragging')) return;
      const now = Date.now();
      if (now - lastPointerMoveAt < 120) return;
      lastPointerMoveAt = now;
      record('youtube-dock', 'drag-move', { pointerType: event.pointerType, x: Math.round(event.clientX), y: Math.round(event.clientY) });
    };
    const onPointerUp = event => {
      if (event.target.closest?.('.youtube-player-panel') || document.querySelector('.youtube-player-panel.is-dragging')) {
        record('youtube-dock', 'pointer-end', { pointerType: event.pointerType, x: Math.round(event.clientX), y: Math.round(event.clientY) });
      }
    };
    const onSeek = event => {
      if (event.target.matches?.('.seek-slider')) record('playback', 'seek', { value: Number(event.target.value) || 0 });
    };
    record('app', 'diagnostics-ready');
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    window.addEventListener('resize', onResize);
    window.addEventListener('online', onNetwork);
    window.addEventListener('offline', onNetwork);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('pointermove', onPointerMove, true);
    window.addEventListener('pointerup', onPointerUp, true);
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('click', onClick, true);
    document.addEventListener('change', onSeek, true);
    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('online', onNetwork);
      window.removeEventListener('offline', onNetwork);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('pointerup', onPointerUp, true);
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('change', onSeek, true);
      logger.destroy();
      loggerRef.current = null;
    };
  }, [environment]);

  if (!enabled || !loggerRef.current && !environment) return null;
  return (
    <div style={{ position: 'fixed', zIndex: 10000, left: 12, bottom: 12, fontFamily: 'system-ui, sans-serif', color: '#f7f2ff' }}>
      {open && <section style={{ width: 'min(320px, calc(100vw - 24px))', marginBottom: 8, padding: 14, borderRadius: 12, border: '1px solid #60477e', background: '#171020', boxShadow: '0 12px 40px #0009' }}>
        <strong style={{ display: 'block', marginBottom: 6 }}>PurpleWave QA diagnostics</strong>
        <div style={{ fontSize: 12, lineHeight: 1.6, color: '#c9bdd8' }}>{environment?.browser} · {environment?.platform} · {environment?.viewport.width}×{environment?.viewport.height}</div>
        <div style={{ fontSize: 12, color: '#c9bdd8', margin: '6px 0 12px' }}>{count} events captured in this browser session.</div>
        <button type="button" onClick={() => loggerRef.current && downloadReport(loggerRef.current, { currentPage: window.location.pathname })} style={{ width: '100%', padding: '10px 12px', borderRadius: 8, background: '#b995ff', color: '#20132e', fontWeight: 700 }}>Export QA report (JSON)</button>
        <p style={{ margin: '10px 0 0', fontSize: 10, lineHeight: 1.5, color: '#a99bb8' }}>Reports stay in this browser until you export them. No automatic upload. Passwords, tokens, emails and user IDs are redacted.</p>
      </section>}
      <button type="button" onClick={() => setOpen(value => !value)} aria-label="Toggle QA diagnostics" style={{ border: '1px solid #8060a8', borderRadius: 999, padding: '9px 13px', background: '#241633', color: '#f7f2ff', fontWeight: 700, boxShadow: '0 5px 18px #0007' }}>QA · {count}</button>
    </div>
  );
}
