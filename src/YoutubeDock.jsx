import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { getYoutubeDockKeyboardState, isTypingTarget } from './youtubeDockKeyboard.js';

/** Floating YouTube dock. Playback's iframe stays mounted across every dock transition. */
// Landscape phones are too short to stack the dock above protected content, so the dock gets its own
// right-hand column and the page and Now Playing overlay are padded away from it (#36).
export const isSideDockLayout = (width = innerWidth, height = innerHeight) => height <= 500 && width > height;
// Gap kept between the top of the page content (below the header and any settings panel) and the dock at rest.
export const DOCK_CONTENT_LANE = 8;

export default function YoutubeDock({ dock, setDock, mode, setMode, activeView, playerExpanded, playerRef, playerError, current, needsUserPlay, playing, startRemotePlayback, pointerDiagnostics, diagnostics }) {
  const panelRef = useRef(null);
  const dragRef = useRef(null);
  // Set when a pointer drag commits, so the click the browser fires on release does not undo it.
  const suppressClickRef = useRef(false);
  const layoutStateRef = useRef({ mode, activeView, playerExpanded });
  layoutStateRef.current = { mode, activeView, playerExpanded };
  const dockStateRef = useRef(dock);
  dockStateRef.current = dock;

  // Space kept between the dock and the bottom playback bar, measured from the rendered bar so a
  // taller phone bar (or one that changes height) is always cleared, plus the bottom safe-area inset.
  const playbackBarClearance = (shell, safeBottom) => {
    const bar = shell?.querySelector('.player-bar')?.getBoundingClientRect();
    const barHeight = bar?.height > 0 ? Math.max(0, innerHeight - bar.top) : (innerWidth <= 760 ? 100 : 88);
    return barHeight + 20 + safeBottom;
  };

  // Bottom of the header (or an open settings panel) as it sits at the top of the page. The dock is fixed, so
  // measuring against the viewport while scrolled left it over the header after scrolling back.
  const headerBottomAtTop = shell => {
    const header = shell.querySelector('.pw-settings-panel') || shell.querySelector('.topbar');
    const bottom = header?.getBoundingClientRect().bottom;
    return bottom ? bottom + window.scrollY : header?.offsetHeight || 105;
  };

  const clamp = (left, top) => {
    const panel = panelRef.current;
    const width = panel?.offsetWidth || (layoutStateRef.current.mode === 'watch' ? 394 : 252);
    const height = panel?.offsetHeight || (layoutStateRef.current.mode === 'watch' ? 260 : 190);
    const css = getComputedStyle(document.documentElement);
    const inset = key => Math.max(0, parseFloat(css.getPropertyValue(key)) || 0);
    const shell = panel?.closest('.app-shell');
    const topbar = shell?.querySelector('.topbar');
    const minLeft = 8 + inset('--pw-safe-left');
    let minTop = 8 + inset('--pw-safe-top');
    const maxLeft = Math.max(minLeft, innerWidth - width - 8 - inset('--pw-safe-right'));
    const barClearance = playbackBarClearance(shell, inset('--pw-safe-bottom'));
    let maxTop = Math.max(minTop, innerHeight - height - barClearance);
    if (isSideDockLayout()) {
      // Right-hand column: vertical position stays free, horizontal position is the reserved column.
      return { left: maxLeft, top: Math.max(minTop, Math.min(maxTop, top)) };
    }
    if (shell?.dataset.view === 'Home' && shell.dataset.playerExpanded !== 'true') {
      // An open settings panel sits between the header and Home content, so the dock zone starts below it.
      const headerBottom = headerBottomAtTop(shell);
      const zoneHeight = parseFloat(shell.style.getPropertyValue('--pw-home-dock-zone')) || (layoutStateRef.current.mode === 'watch' ? 270 : 178);
      minTop = headerBottom + inset('--pw-safe-top') + 8;
      maxTop = Math.max(minTop, headerBottom + zoneHeight - height - 8);
    } else if (shell?.dataset.playerExpanded === 'true') {
      const reserved = parseFloat(shell.style.getPropertyValue('--pw-expanded-dock-reserve')) || 320;
      minTop = Math.max(minTop, innerHeight - reserved);
      maxTop = Math.max(minTop, innerHeight - height - barClearance);
    } else {
      // Scrolling views (Search, Library, Settings…): keep the header, search box and an open settings panel
      // clear at rest. The page is padded by the dock's footprint (--pw-dock-scroll-reserve), so any row
      // under the dock can be scrolled up into the space above it. On screens too short for both, the dock sits
      // as low as the playback bar allows and scrolling still reaches everything.
      const content = shell?.querySelector('.content-scroll');
      const contentTop = content ? content.getBoundingClientRect().top + scrollY : 0;
      minTop = Math.min(maxTop, Math.max(minTop, contentTop + DOCK_CONTENT_LANE));
    }
    return { left: Math.max(minLeft, Math.min(maxLeft, left)), top: Math.max(minTop, Math.min(maxTop, top)) };
  };

  const syncLayoutVariables = () => {
    const shell = panelRef.current?.closest('.app-shell');
    if (!shell) return;
    const css = getComputedStyle(document.documentElement);
    const safeTop = Math.max(0, parseFloat(css.getPropertyValue('--pw-safe-top')) || 0);
    const headerBottom = headerBottomAtTop(shell);
    const compactZone = 202;
    const watchZone = innerWidth <= 760 ? 244 : 272;
    shell.style.setProperty('--pw-home-dock-top', `${headerBottom + safeTop + 8}px`);
    shell.style.setProperty('--pw-home-dock-zone', `${layoutStateRef.current.mode === 'watch' ? watchZone : compactZone}px`);
    const cap = innerWidth <= 760 ? 300 : 310;
    shell.style.setProperty('--pw-expanded-dock-cap', `${cap}px`);
    const safeBottom = Math.max(0, parseFloat(css.getPropertyValue('--pw-safe-bottom')) || 0);
    const clearance = playbackBarClearance(shell, safeBottom);
    shell.style.setProperty('--pw-dock-bar-clearance', `${clearance}px`);
    shell.dataset.dockLayout = isSideDockLayout() ? 'side' : 'stack';
    const panel = panelRef.current;
    const visible = !dockStateRef.current.hidden;
    // Now Playing keeps only the space the dock really occupies (bar clearance + measured dock height),
    // so the artwork gets everything else. The cap still bounds the dock's own max-height, which keeps
    // this measurement from feeding back into itself.
    const dockHeight = panel.offsetHeight || panel.getBoundingClientRect().height;
    shell.style.setProperty('--pw-expanded-dock-reserve', `${!visible ? clearance + 8 : dockHeight ? Math.min(cap + safeBottom, Math.ceil(clearance + dockHeight + 12)) : cap + safeBottom}px`);
    const rect = panel.getBoundingClientRect();
    shell.style.setProperty('--pw-dock-side-reserve', `${visible ? Math.ceil(panel.offsetWidth || rect.width) + 16 : 0}px`);
    shell.style.setProperty('--pw-dock-scroll-reserve', `${visible && rect.height > 0 ? Math.max(0, Math.ceil(innerHeight - rect.top)) + 8 : 0}px`);
  };

  // Clamp the position the user chose (requestedLeft/Top) to the current layout. Clamping from the
  // last clamped value ratcheted: a header that was briefly taller at load pushed the saved top down for
  // good. A side-column layout also places a dock that has never been moved, as that column has no CSS anchor.
  const reclampDock = prev => {
    if (prev.hidden) return prev;
    if (prev.left === null || prev.top === null) {
      return isSideDockLayout() ? { ...prev, ...clamp(innerWidth, innerHeight) } : prev;
    }
    const next = clamp(prev.requestedLeft ?? prev.left, prev.requestedTop ?? prev.top);
    return next.left === prev.left && next.top === prev.top ? prev : { ...prev, ...next };
  };

  const handleKeyDown = event => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'h', 'H'].includes(event.key)) return;
    if (isTypingTarget(event.target) || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    event.stopPropagation();
    diagnostics?.record('dock', 'keyboard-command', { key: event.key, hidden: dock.hidden, mode });
    const panel = panelRef.current;
    const rect = panel?.getBoundingClientRect();
    const next = getYoutubeDockKeyboardState(
      dock,
      event.key,
      { width: innerWidth, height: innerHeight },
      { width: panel?.offsetWidth || rect?.width || 252, height: panel?.offsetHeight || rect?.height || 170 },
      event.shiftKey
    );
    if (next) setDock(next.left !== null && next.top !== null ? { ...next, requestedLeft: next.left, requestedTop: next.top } : next);
  };

  useLayoutEffect(() => {
    syncLayoutVariables();
    setDock(reclampDock);
  }, [mode, activeView, playerExpanded]);

  // The scroll and side reserves follow the dock's rendered position.
  useLayoutEffect(() => { if (!dragRef.current) syncLayoutVariables(); }, [dock.left, dock.top, dock.hidden]);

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
    drag.panel.style.removeProperty('--pw-drag-x');
    drag.panel.style.removeProperty('--pw-drag-y');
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
    const committed = drag.moved;
    const position = committed ? clamp(drag.left + dx, drag.top + dy) : { left: dock.left ?? drag.left, top: dock.top ?? drag.top };
    const width = drag.panel.offsetWidth || (mode === 'watch' ? 394 : 252);
    const height = drag.panel.offsetHeight || (mode === 'watch' ? 260 : 190);
    const swipeAway = committed && !cancelled
      && Math.abs(dx) > 85
      && Math.abs(dx) > Math.abs(dy) * 1.2
      && ((dx < 0 && position.left <= 24) || (dx > 0 && position.left + width >= innerWidth - 24));
    pointerDiagnostics?.end(event, cancelled ? 'cancel' : 'up', {
      action: 'dock-drag', moved: drag.moved, hiddenAtStart: drag.hiddenAtStart,
      dx: Math.round(dx), dy: Math.round(dy), mode, position,
      bounds: { left: Math.round(position.left), top: Math.round(position.top), right: Math.round(position.left + width), bottom: Math.round(position.top + height) },
      hidden: swipeAway || (cancelled ? dock.hidden : false),
    });
    if (committed) {
      // Keep the rendered coordinates in sync before transient drag styles are removed.
      drag.panel.style.setProperty('--pw-dock-left', `${position.left}px`);
      drag.panel.style.setProperty('--pw-dock-top', `${position.top}px`);
      const side = swipeAway ? (dx < 0 ? 'left' : 'right') : position.left + width / 2 < innerWidth / 2 ? 'left' : 'right';
      diagnostics?.record('dock', cancelled ? 'drag-cancel' : swipeAway ? 'swipe-away' : 'drag-commit', { ...position, side, hidden: swipeAway, cancelled, mode });
      setDock(prev => ({ ...prev, ...position, requestedLeft: position.left, requestedTop: position.top, hidden: swipeAway, side }));
      if (!cancelled) suppressClickRef.current = true;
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
    pointerDiagnostics?.move(event, { action: 'dock-drag', moved: drag.moved, mode });
    if (!drag.moved) return;
    const position = clamp(drag.left + dx, drag.top + dy);
    drag.panel.style.setProperty('--pw-drag-x', `${position.left - drag.left}px`);
    drag.panel.style.setProperty('--pw-drag-y', `${position.top - drag.top}px`);
  };
  const cancel = event => finish(event, true);

  const begin = event => {
    if (dragRef.current || (event.button !== undefined && event.button !== 0)) return;
    event.preventDefault();
    suppressClickRef.current = false;
    const panel = panelRef.current;
    const rect = panel.getBoundingClientRect();
    const width = panel.offsetWidth || 252;
    const left = dock.hidden ? (dock.side === 'left' ? 8 : Math.max(8, innerWidth - width - 8)) : rect.left;
    const top = dock.hidden ? clamp(left, rect.top).top : rect.top;
    pointerDiagnostics?.start(event, { action: 'dock-drag', targetCategory: 'dock-handle', mode, hidden: dock.hidden, position: { left: Math.round(left), top: Math.round(top) }, bounds: { left: Math.round(rect.left), top: Math.round(rect.top), right: Math.round(rect.right), bottom: Math.round(rect.bottom) } });
    const drag = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, lastX: event.clientX, lastY: event.clientY, left, top, moved: false, hiddenAtStart: dock.hidden, panel, handle: event.currentTarget };
    drag.move = move;
    drag.end = event => finish(event);
    drag.cancel = cancel;
    drag.interrupt = () => dragRef.current && finish({ pointerId: drag.pointerId, clientX: drag.lastX, clientY: drag.lastY }, true);
    drag.visibility = () => { if (document.visibilityState === 'hidden') drag.interrupt(); };
    dragRef.current = drag;
    panel.classList.add('is-dragging');
    panel.style.setProperty('--pw-dock-left', `${left}px`);
    panel.style.setProperty('--pw-dock-top', `${top}px`);
    panel.style.setProperty('--pw-drag-left', `${left}px`);
    panel.style.setProperty('--pw-drag-top', `${top}px`);
    panel.style.setProperty('--pw-drag-x', '0px');
    panel.style.setProperty('--pw-drag-y', '0px');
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
    const reclamp = event => {
      if (dragRef.current) return;
      // A viewport that shrinks while a text field has focus is the on-screen keyboard (layout-resizing
      // browsers). Clamping into the shortened viewport pushed the dock up over the search box being typed
      // in; leave it where it is (behind the keyboard at worst) and reclamp once the field loses focus.
      if (event?.type !== 'orientationchange' && isTypingTarget(document.activeElement)) return;
      syncLayoutVariables();
      setDock(reclampDock);
    };
    window.addEventListener('resize', reclamp);
    window.addEventListener('orientationchange', reclamp);
    window.visualViewport?.addEventListener('resize', reclamp);
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(reclamp) : null;
    if (observer && panelRef.current) observer.observe(panelRef.current);
    const topbar = panelRef.current?.closest('.app-shell')?.querySelector('.topbar');
    if (observer && topbar) observer.observe(topbar);
    const playbackBar = panelRef.current?.closest('.app-shell')?.querySelector('.player-bar');
    if (observer && playbackBar) observer.observe(playbackBar);
    // Opening or closing the settings panel moves the page content without resizing the topbar.
    const mainArea = panelRef.current?.closest('.app-shell')?.querySelector('.main-area');
    if (observer && mainArea) observer.observe(mainArea);
    return () => {
      window.removeEventListener('resize', reclamp);
      window.removeEventListener('orientationchange', reclamp);
      window.visualViewport?.removeEventListener('resize', reclamp);
      observer?.disconnect();
      cleanup(dragRef.current);
    };
  }, []);

  return <section ref={panelRef} id="youtube-player-panel" className={`youtube-player-panel ${mode} ${dock.left !== null && dock.top !== null ? 'has-custom-position' : ''} ${dock.hidden ? `dock-hidden dock-hidden-${dock.side}` : ''}`} aria-label="YouTube player" style={dock.left !== null && dock.top !== null ? { left: `${dock.left}px`, top: `${dock.top}px`, right: 'auto', bottom: 'auto', '--pw-dock-left': `${dock.left}px`, '--pw-dock-top': `${dock.top}px` } : undefined}>
    <div className="youtube-player-heading"><button type="button" className={`youtube-dock-handle ${dock.hidden ? 'is-edge-handle' : ''}`} aria-label={dock.hidden ? 'Bring YouTube player back' : 'Drag YouTube player'} title={dock.hidden ? 'Drag to bring player back' : 'Drag to move player'} aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Shift+ArrowLeft Shift+ArrowRight H" aria-controls="youtube-player-panel" aria-expanded={!dock.hidden} aria-describedby="youtube-dock-help" onPointerDown={begin} onKeyDown={handleKeyDown} onClick={event => {
      // Swallow only the pointer click that ends a drag; keyboard clicks (detail 0) always restore.
      const afterDrag = suppressClickRef.current && event.detail > 0;
      suppressClickRef.current = false;
      if (afterDrag) return;
      if (dock.hidden) { diagnostics?.record('dock', 'restore-click', { side: dock.side, mode }); setDock(prev => ({ ...prev, hidden: false })); } }}><span /></button><div className="youtube-view-switch"><button className={mode === 'compact' ? 'active' : ''} onClick={() => { diagnostics?.record('dock', 'mode-change', { from: mode, to: 'compact' }); setMode('compact'); }}>Compact</button><button className={mode === 'watch' ? 'active' : ''} onClick={() => { diagnostics?.record('dock', 'mode-change', { from: mode, to: 'watch' }); setMode('watch'); }}>Watch video</button></div></div>
    <span id="youtube-dock-help" className="pw-visually-hidden">With this handle focused, use arrow keys to move the player 40 pixels. Press Shift and Left or Right to dock it to that edge. Press H to hide it. Focus the edge handle and press Enter or Space to restore it.</span>
    <div className="youtube-embed" aria-label="Official YouTube video player"><div ref={playerRef} id="purplewave-youtube-player" /></div>
    {playerError && <div className="youtube-player-message error" role="status"><span>{playerError}</span>{current?.id && <a href={`https://www.youtube.com/watch?v=${encodeURIComponent(current.id)}`} target="_blank" rel="noreferrer">Open in YouTube</a>}</div>}
    {!playerError && needsUserPlay && playing && <div className="youtube-player-message" role="status"><span>Tap to start playback on this device.</span><button onClick={startRemotePlayback}>Tap to play</button></div>}
  </section>;
}
