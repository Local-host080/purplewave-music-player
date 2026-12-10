import React, { useEffect, useRef } from 'react';

/** Floating YouTube dock. Playback's iframe stays mounted across every dock transition. */
export default function YoutubeDock({ dock, setDock, mode, setMode, playerRef, playerError, current, needsUserPlay, playing, startRemotePlayback }) {
  const panelRef = useRef(null);
  const dragRef = useRef(null);

  const clamp = (left, top) => {
    const panel = panelRef.current;
    const width = panel?.offsetWidth || (mode === 'watch' ? 394 : 252);
    const height = panel?.offsetHeight || (mode === 'watch' ? 260 : 190);
    const css = getComputedStyle(document.documentElement);
    const inset = key => Math.max(0, parseFloat(css.getPropertyValue(key)) || 0);
    const minLeft = 8 + inset('--pw-safe-left');
    const minTop = 8 + inset('--pw-safe-top');
    const maxLeft = Math.max(minLeft, innerWidth - width - 8 - inset('--pw-safe-right'));
    const playbackBarClearance = (innerWidth <= 760 ? 76 : 88) + 20 + inset('--pw-safe-bottom');
    const maxTop = Math.max(minTop, innerHeight - height - playbackBarClearance);
    return { left: Math.max(minLeft, Math.min(maxLeft, left)), top: Math.max(minTop, Math.min(maxTop, top)) };
  };

  useEffect(() => { try { localStorage.setItem('pw-youtube-dock-v1', JSON.stringify(dock)); } catch {} }, [dock]);

  const cleanup = drag => {
    if (!drag) return;
    window.removeEventListener('pointermove', drag.move);
    window.removeEventListener('pointerup', drag.end);
    window.removeEventListener('pointercancel', drag.cancel);
    window.removeEventListener('lostpointercapture', drag.interrupt);
    window.removeEventListener('blur', drag.interrupt);
    document.removeEventListener('visibilitychange', drag.visibility);
    drag.panel.classList.remove('is-dragging');
    drag.panel.style.removeProperty('--pw-drag-left');
    drag.panel.style.removeProperty('--pw-drag-top');
    try {
      if (drag.pointerId !== undefined && drag.handle?.hasPointerCapture?.(drag.pointerId)) {
        drag.handle.releasePointerCapture?.(drag.pointerId);
      }
    } catch {}
    if (dragRef.current === drag) dragRef.current = null;
  };

  const finish = (event, cancelled = false) => {
    const drag = dragRef.current;
    if (!drag || (drag.pointerId !== undefined && event.pointerId !== drag.pointerId)) return;
    if (drag.moved && !cancelled && Number.isFinite(event.clientX)) {
      drag.lastX = event.clientX;
      drag.lastY = event.clientY;
    }
    const dx = drag.lastX - drag.startX;
    const dy = drag.lastY - drag.startY;
    if (drag.moved) {
      const position = clamp(drag.left + dx, drag.top + dy);
      const width = drag.panel.offsetWidth || (mode === 'watch' ? 394 : 252);
      const swipeAway = !cancelled
        && Math.abs(dx) > 85
        && Math.abs(dx) > Math.abs(dy) * 1.2
        && ((dx < 0 && position.left <= 24) || (dx > 0 && position.left + width >= innerWidth - 24));
      if (swipeAway) setDock(prev => ({ ...prev, hidden: true, side: dx < 0 ? 'left' : 'right' }));
      else {
        setDock(prev => ({ ...prev, ...position, hidden: false, side: position.left + width / 2 < innerWidth / 2 ? 'left' : 'right' }));
      }
    } else if (drag.hiddenAtStart) setDock(prev => ({ ...prev, hidden: false }));
    cleanup(drag);
  };

  const move = event => {
    const drag = dragRef.current;
    if (!drag || (drag.pointerId !== undefined && event.pointerId !== drag.pointerId)) return;
    drag.lastX = event.clientX;
    drag.lastY = event.clientY;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (Math.abs(dx) + Math.abs(dy) > 5) drag.moved = true;
    if (!drag.moved) return;
    const position = clamp(drag.left + dx, drag.top + dy);
    drag.panel.style.setProperty('--pw-drag-left', `${position.left}px`);
    drag.panel.style.setProperty('--pw-drag-top', `${position.top}px`);
  };
  const cancel = event => finish(event, true);

  const begin = event => {
    if (dragRef.current || (event.button !== undefined && event.button !== 0)) return;
    event.preventDefault();
    const panel = panelRef.current;
    const rect = panel.getBoundingClientRect();
    const width = panel.offsetWidth || 252;
    const left = dock.hidden ? (dock.side === 'left' ? 8 : Math.max(8, innerWidth - width - 8)) : rect.left;
    const top = dock.hidden ? clamp(left, rect.top).top : rect.top;
    const drag = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, lastX: event.clientX, lastY: event.clientY, left, top, moved: false, hiddenAtStart: dock.hidden, panel, handle: event.currentTarget };
    drag.move = move;
    drag.end = event => finish(event);
    drag.cancel = cancel;
    drag.interrupt = () => dragRef.current && finish({ pointerId: drag.pointerId, clientX: drag.lastX, clientY: drag.lastY }, true);
    drag.visibility = () => { if (document.visibilityState === 'hidden') drag.interrupt(); };
    dragRef.current = drag;
    panel.classList.add('is-dragging');
    panel.style.setProperty('--pw-drag-left', `${left}px`);
    panel.style.setProperty('--pw-drag-top', `${top}px`);
    if (dock.hidden) setDock(prev => ({ ...prev, left, top, hidden: false }));
    event.currentTarget.setPointerCapture?.(event.pointerId);
    window.addEventListener('pointermove', drag.move);
    window.addEventListener('pointerup', drag.end);
    window.addEventListener('pointercancel', drag.cancel);
    window.addEventListener('lostpointercapture', drag.interrupt);
    window.addEventListener('blur', drag.interrupt);
    document.addEventListener('visibilitychange', drag.visibility);
  };

  useEffect(() => {
    const reclamp = () => setDock(prev => {
      if (prev.hidden || prev.left === null || prev.top === null) return prev;
      const next = clamp(prev.left, prev.top);
      return next.left === prev.left && next.top === prev.top ? prev : { ...prev, ...next };
    });
    window.addEventListener('resize', reclamp);
    window.addEventListener('orientationchange', reclamp);
    window.visualViewport?.addEventListener('resize', reclamp);
    const observer = typeof ResizeObserver !== 'undefined' && panelRef.current ? new ResizeObserver(reclamp) : null;
    if (observer && panelRef.current) observer.observe(panelRef.current);
    return () => {
      window.removeEventListener('resize', reclamp);
      window.removeEventListener('orientationchange', reclamp);
      window.visualViewport?.removeEventListener('resize', reclamp);
      observer?.disconnect();
      cleanup(dragRef.current);
    };
  }, []);

  return <section ref={panelRef} className={`youtube-player-panel ${mode} ${dock.hidden ? `dock-hidden dock-hidden-${dock.side}` : ''}`} aria-label="YouTube player" style={dock.left !== null && dock.top !== null ? { '--pw-dock-left': `${dock.left}px`, '--pw-dock-top': `${dock.top}px` } : undefined}>
    <button type="button" className={`youtube-dock-handle ${dock.hidden ? 'is-edge-handle' : ''}`} aria-label={dock.hidden ? 'Bring YouTube player back' : 'Drag YouTube player'} title={dock.hidden ? 'Drag to bring player back' : 'Drag to move player'} onPointerDown={begin} onClick={() => { if (dock.hidden) setDock(prev => ({ ...prev, hidden: false })); }}><span /></button>
    <div className="youtube-player-heading"><span>{mode === 'compact' ? 'COMPACT PLAYER' : 'WATCH VIDEO'}</span><div className="youtube-view-switch"><button className={mode === 'compact' ? 'active' : ''} onClick={() => setMode('compact')}>Compact</button><button className={mode === 'watch' ? 'active' : ''} onClick={() => setMode('watch')}>Watch video</button></div></div>
    <div className="youtube-embed" aria-label="Official YouTube video player"><div ref={playerRef} id="purplewave-youtube-player" /></div>
    {playerError && <div className="youtube-player-message error" role="status"><span>{playerError}</span>{current?.id && <a href={`https://www.youtube.com/watch?v=${encodeURIComponent(current.id)}`} target="_blank" rel="noreferrer">Open in YouTube</a>}</div>}
    {!playerError && needsUserPlay && playing && <div className="youtube-player-message" role="status"><span>Tap to start playback on this device.</span><button onClick={startRemotePlayback}>Tap to play</button></div>}
  </section>;
}
