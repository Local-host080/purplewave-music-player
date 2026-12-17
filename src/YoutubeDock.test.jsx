import React, { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import YoutubeDock from './YoutubeDock.jsx';

const initialDock = { left: 200, top: 120, hidden: false, side: 'right' };
const defaultDock = { left: null, top: null, hidden: false, side: 'right' };

function Harness({ initial = initialDock, initialMode = 'compact', view = 'Search', expanded = false, diagnostics, pointerDiagnostics }) {
  const [dock, setDock] = useState(initial);
  const [mode, setMode] = useState(initialMode);
  return <div className="app-shell" data-view={view} data-player-expanded={expanded ? 'true' : 'false'}>
    <header className="topbar" />
    <main className="main-area"><div className="content-scroll">
      <section className="hero-card" data-testid="home-hero" />
      <section className="album-grid" data-testid="home-cards" />
    </div></main>
    {expanded && <section className="mobile-player-overlay" data-testid="now-playing-protected">
      <img className="expanded-art" data-testid="now-playing-art" alt="Protected artwork" />
      <div className="expanded-progress" data-testid="now-playing-progress" />
      <div className="expanded-controls" data-testid="now-playing-controls" />
    </section>}
    <output data-testid="dock-state">{JSON.stringify(dock)}</output>
    <YoutubeDock dock={dock} setDock={setDock} mode={mode} setMode={setMode} activeView={view} playerExpanded={expanded} playerRef={{ current: null }} current={{ id: 'video' }} playing={false} needsUserPlay={false} diagnostics={diagnostics} pointerDiagnostics={pointerDiagnostics} />
    <div className="player-bar" data-testid="playback-bar" />
  </div>;
}

function pointer(target, type, { pointerId = 1, pointerType = 'touch', clientX = 250, clientY = 160, button = 0 } = {}) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  for (const [key, value] of Object.entries({ pointerId, pointerType, clientX, clientY, button })) {
    Object.defineProperty(event, key, { configurable: true, value });
  }
  fireEvent(target, event);
}

function readDock() { return JSON.parse(screen.getByTestId('dock-state').textContent); }
function intersects(a, b) { return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top; }
function beginAndMove({ pointerId = 1, pointerType = 'touch', startX = 250, startY = 160, endX = 300, endY = 210 } = {}) {
  const handle = screen.getByRole('button', { name: /drag youtube player|bring youtube player back/i });
  pointer(handle, 'pointerdown', { pointerId, pointerType, clientX: startX, clientY: startY });
  pointer(window, 'pointermove', { pointerId, pointerType, clientX: endX, clientY: endY });
}

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 800 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 700 });
  HTMLElement.prototype.setPointerCapture = vi.fn();
  HTMLElement.prototype.hasPointerCapture = vi.fn(() => true);
  HTMLElement.prototype.releasePointerCapture = vi.fn();
  HTMLElement.prototype.getBoundingClientRect = function () {
    const rect = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON() {} });
    const shell = this.closest?.('.app-shell');
    if (this.classList?.contains('youtube-player-panel')) {
      const width = this.offsetWidth, height = this.offsetHeight;
      const customLeft = parseFloat(this.style.getPropertyValue('--pw-drag-left') || this.style.getPropertyValue('--pw-dock-left'));
      const customTop = parseFloat(this.style.getPropertyValue('--pw-drag-top') || this.style.getPropertyValue('--pw-dock-top'));
      if (Number.isFinite(customLeft) && Number.isFinite(customTop)) {
        const dragX = parseFloat(this.style.getPropertyValue('--pw-drag-x')) || 0;
        const dragY = parseFloat(this.style.getPropertyValue('--pw-drag-y')) || 0;
        return rect(customLeft + dragX, customTop + dragY, width, height);
      }
      if (shell?.dataset.view === 'Home' && shell.dataset.playerExpanded !== 'true') {
        return rect(window.innerWidth - width - 16, parseFloat(shell.style.getPropertyValue('--pw-home-dock-top')) || 113, width, height);
      }
      if (shell?.dataset.playerExpanded === 'true') return rect(window.innerWidth - width - 10, window.innerHeight - 96 - height, width, height);
      return rect(200, 120, width, height);
    }
    if (this.classList?.contains('topbar')) return rect(0, 0, window.innerWidth, window.innerWidth <= 760 ? 142 : 105);
    if (this.classList?.contains('content-scroll')) {
      const header = (window.innerWidth <= 760 ? 142 : 105) + (window.__qaHeaderGrowth || 0);
      const zone = parseFloat(shell?.style.getPropertyValue('--pw-home-dock-zone')) || 202;
      const home = shell?.dataset.view === 'Home' && shell.dataset.playerExpanded !== 'true';
      return rect(0, header + (home ? zone + 16 : 0), window.innerWidth, window.innerHeight);
    }
    if (this.dataset?.testid === 'home-hero' || this.dataset?.testid === 'home-cards') {
      const content = shell?.querySelector('.content-scroll')?.getBoundingClientRect();
      const top = (content?.top || 0) + (this.dataset.testid === 'home-cards' ? 360 : 0);
      return rect(16, top, window.innerWidth - 32, 300);
    }
    if (this.dataset?.testid === 'now-playing-protected') {
      const reserve = parseFloat(shell?.style.getPropertyValue('--pw-expanded-dock-reserve')) || 310;
      return rect(0, 0, window.innerWidth, window.innerHeight - reserve);
    }
    if (this.dataset?.testid === 'now-playing-art') return rect(50, 70, 250, 250);
    if (this.dataset?.testid === 'now-playing-progress') return rect(30, window.innerHeight - 310 - 150, window.innerWidth - 60, 36);
    if (this.dataset?.testid === 'now-playing-controls') return rect(30, window.innerHeight - 310 - 80, window.innerWidth - 60, 80);
    if (this.dataset?.testid === 'playback-bar') {
      const height = window.innerWidth <= 760 ? 76 : 88;
      return rect(0, window.innerHeight - height, window.innerWidth, height);
    }
    return rect(0, 0, 0, 0);
  };
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get() {
    if (!this.classList?.contains('youtube-player-panel')) return 0;
    const shell = this.closest('.app-shell');
    const watch = this.classList.contains('watch');
    if (shell?.dataset.playerExpanded === 'true') return watch ? Math.min(220, window.innerWidth * .58) : Math.min(164, window.innerWidth * .43);
    if (shell?.dataset.view === 'Home') return watch ? Math.min(window.innerWidth <= 760 ? 320 : 360, window.innerWidth - (window.innerWidth <= 760 ? 40 : 32)) : Math.min(224, window.innerWidth - 40);
    return watch ? 394 : 252;
  } });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get() {
    if (!this.classList?.contains('youtube-player-panel')) return 0;
    const shell = this.closest('.app-shell');
    const watch = this.classList.contains('watch');
    if (shell?.dataset.playerExpanded === 'true') return watch ? 174 : 134;
    if (shell?.dataset.view === 'Home') return watch ? Math.round(this.offsetWidth * 9 / 16) + 52 : 180;
    return watch ? 260 : 190;
  } });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('YoutubeDock pointer lifecycle', () => {
  it('records the mounted dock drag, bounds, keyboard and mode events', () => {
    const diagnostics = { record: vi.fn() };
    const pointerDiagnostics = { start: vi.fn(), move: vi.fn(), end: vi.fn() };
    render(<Harness diagnostics={diagnostics} pointerDiagnostics={pointerDiagnostics} />);
    const handle = screen.getByRole('button', { name: /drag youtube player/i });
    pointer(handle, 'pointerdown', { pointerId: 7, pointerType: 'touch' });
    pointer(window, 'pointermove', { pointerId: 7, pointerType: 'touch', clientX: 300, clientY: 210 });
    pointer(window, 'pointerup', { pointerId: 7, pointerType: 'touch', clientX: 310, clientY: 220 });

    expect(pointerDiagnostics.start).toHaveBeenCalledWith(expect.objectContaining({ pointerId: 7 }), expect.objectContaining({ action: 'dock-drag', targetCategory: 'dock-handle', mode: 'compact' }));
    expect(pointerDiagnostics.move).toHaveBeenCalledWith(expect.objectContaining({ pointerId: 7 }), expect.objectContaining({ action: 'dock-drag' }));
    expect(pointerDiagnostics.end).toHaveBeenCalledWith(expect.objectContaining({ pointerId: 7 }), 'up', expect.objectContaining({ moved: true, mode: 'compact', position: { left: 260, top: 180 }, bounds: expect.objectContaining({ left: 260, top: 180 }) }));
    expect(diagnostics.record).toHaveBeenCalledWith('dock', 'drag-commit', expect.objectContaining({ left: 260, top: 180, hidden: false }));

    fireEvent.click(screen.getByRole('button', { name: 'Watch video' }));
    fireEvent.keyDown(screen.getByRole('button', { name: /drag youtube player/i }), { key: 'ArrowRight' });
    expect(diagnostics.record).toHaveBeenCalledWith('dock', 'mode-change', { from: 'compact', to: 'watch' });
    expect(diagnostics.record).toHaveBeenCalledWith('dock', 'keyboard-command', expect.objectContaining({ key: 'ArrowRight', mode: 'watch' }));
  });

  it('keeps the drag affordance in the header, clear of iframe controls', () => {
    render(<Harness />);
    const handle = screen.getByRole('button', { name: /drag youtube player/i });
    const iframeHost = document.getElementById('purplewave-youtube-player');
    expect(handle.parentElement).toBe(screen.getByLabelText('YouTube player').querySelector('.youtube-player-heading'));
    expect(handle.contains(iframeHost)).toBe(false);
    expect(iframeHost.closest('.youtube-dock-handle')).toBeNull();
  });

  it('retains the dropped touch position after release (regression for #33)', async () => {
    render(<Harness />);
    const panel = screen.getByLabelText('YouTube player');
    const iframeHost = document.getElementById('purplewave-youtube-player');
    beginAndMove();
    expect(panel.style.getPropertyValue('--pw-drag-x')).toBe('50px');
    expect(panel.getBoundingClientRect().left).toBe(250);
    pointer(window, 'pointerup', { clientX: 315, clientY: 225 });
    expect(panel.getBoundingClientRect().left).toBe(265);
    await waitFor(() => expect(readDock()).toMatchObject({ left: 265, top: 185, hidden: false }));
    expect(panel.style.getPropertyValue('--pw-dock-left')).toBe('265px');
    expect(panel.style.getPropertyValue('--pw-dock-top')).toBe('185px');
    expect(panel.style.getPropertyValue('--pw-drag-x')).toBe('');
    expect(document.getElementById('purplewave-youtube-player')).toBe(iframeHost);
  });

  it.each(['mouse', 'pen'])('supports %s drags', async pointerType => {
    render(<Harness />);
    beginAndMove({ pointerType });
    pointer(window, 'pointerup', { pointerType, clientX: 300, clientY: 210 });
    await waitFor(() => expect(readDock()).toMatchObject({ left: 250, top: 170 }));
  });

  it('ignores a second pointer and releases the original drag only', async () => {
    render(<Harness />);
    const handle = screen.getByRole('button', { name: /drag youtube player/i });
    pointer(handle, 'pointerdown', { pointerId: 1 });
    pointer(handle, 'pointerdown', { pointerId: 2, clientX: 500, clientY: 500 });
    pointer(window, 'pointermove', { pointerId: 2, clientX: 700, clientY: 650 });
    pointer(window, 'pointerup', { pointerId: 2, clientX: 700, clientY: 650 });
    expect(screen.getByLabelText('YouTube player').classList.contains('is-dragging')).toBe(true);
    pointer(window, 'pointermove', { pointerId: 1, clientX: 300, clientY: 210 });
    pointer(window, 'pointerup', { pointerId: 1, clientX: 300, clientY: 210 });
    await waitFor(() => expect(readDock()).toMatchObject({ left: 250, top: 170 }));
  });

  it.each(['pointercancel', 'lostpointercapture', 'blur', 'visibilitychange'])('cleans up on %s', type => {
    render(<Harness />);
    beginAndMove();
    if (type === 'visibilitychange') Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    if (type === 'pointercancel') pointer(window, 'pointercancel');
    else fireEvent(type === 'visibilitychange' ? document : window, new Event(type));
    expect(screen.getByLabelText('YouTube player').classList.contains('is-dragging')).toBe(false);
  });

  it('cancels pointer capture and keeps the latest valid position', async () => {
    render(<Harness />);
    beginAndMove();
    pointer(window, 'pointercancel', { clientX: 300, clientY: 210 });
    await waitFor(() => expect(readDock()).toMatchObject({ left: 250, top: 170 }));
    expect(screen.getByLabelText('YouTube player').classList.contains('is-dragging')).toBe(false);
  });

  // Regression coverage for #33: interrupted drags must keep the last valid
  // position, end the drag and detach every window/document listener.
  const interruptions = [
    ['lost pointer capture', () => fireEvent(window, new Event('lostpointercapture'))],
    ['window blur', () => fireEvent(window, new Event('blur'))],
    ['tab becoming hidden', () => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      fireEvent(document, new Event('visibilitychange'));
    }],
  ];
  it.each(interruptions)('ends the drag on %s and keeps the latest valid position', async (_name, interrupt) => {
    render(<Harness />);
    beginAndMove();
    interrupt();
    await waitFor(() => expect(readDock()).toMatchObject({ left: 250, top: 170, hidden: false }));
    const panel = screen.getByLabelText('YouTube player');
    expect(panel.classList.contains('is-dragging')).toBe(false);
    expect(panel.style.getPropertyValue('--pw-drag-x')).toBe('');
    pointer(window, 'pointermove', { clientX: 500, clientY: 400 });
    pointer(window, 'pointerup', { clientX: 500, clientY: 400 });
    expect(readDock()).toMatchObject({ left: 250, top: 170 });
    delete document.visibilityState;
  });

  it('ignores a visibilitychange that leaves the tab visible', () => {
    render(<Harness />);
    beginAndMove();
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    fireEvent(document, new Event('visibilitychange'));
    expect(screen.getByLabelText('YouTube player').classList.contains('is-dragging')).toBe(true);
    delete document.visibilityState;
  });

  it('clamps to viewport after rotation without resetting a valid position', async () => {
    render(<Harness />);
    beginAndMove({ startX: 250, startY: 160, endX: 900, endY: 900 });
    pointer(window, 'pointerup', { clientX: 900, clientY: 900 });
    await waitFor(() => expect(readDock()).toMatchObject({ left: 540, top: 402 }));
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 500 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 400 });
    fireEvent(window, new Event('orientationchange'));
    await waitFor(() => expect(readDock()).toMatchObject({ left: 240, top: 114 }));
    fireEvent(window, new Event('resize'));
    expect(readDock()).toMatchObject({ left: 240, top: 114 });
  });

  it('respects safe-area insets when clamping', async () => {
    const original = window.getComputedStyle;
    vi.spyOn(window, 'getComputedStyle').mockImplementation((...args) => {
      const style = original(...args);
      return { ...style, getPropertyValue: key => ({
        '--pw-safe-left': '20px', '--pw-safe-right': '30px', '--pw-safe-top': '30px', '--pw-safe-bottom': '40px',
      }[key] || style.getPropertyValue(key)) };
    });
    render(<Harness />);
    beginAndMove({ startX: 250, startY: 160, endX: 1000, endY: 900 });
    pointer(window, 'pointerup', { clientX: 1000, clientY: 900 });
    await waitFor(() => expect(readDock()).toMatchObject({ left: 510, top: 362 }));
  });

  it('supports edge swipe-away and click-to-restore', async () => {
    render(<Harness />);
    beginAndMove({ startX: 250, startY: 160, endX: -20, endY: 162 });
    pointer(window, 'pointerup', { clientX: -20, clientY: 162 });
    await waitFor(() => expect(readDock()).toMatchObject({ hidden: true, side: 'left' }));
    fireEvent.click(screen.getByRole('button', { name: /bring youtube player back/i }));
    await waitFor(() => expect(readDock()).toMatchObject({ hidden: false }));
  });

  it.each(['compact', 'watch'])('keeps %s layout coordinates within the viewport and below the playback bar', async mode => {
    render(<Harness />);
    if (mode === 'watch') fireEvent.click(screen.getByRole('button', { name: 'Watch video' }));
    beginAndMove({ startX: 250, startY: 160, endX: 1000, endY: 900 });
    pointer(window, 'pointerup', { clientX: 1000, clientY: 900 });
    const player = screen.getByLabelText('YouTube player');
    const { left, top } = await waitFor(() => readDock());
    expect(left).toBeGreaterThanOrEqual(8);
    expect(left + (mode === 'watch' ? 394 : 252)).toBeLessThanOrEqual(window.innerWidth - 8);
    expect(top).toBeGreaterThanOrEqual(8);
    expect(top + 190).toBeLessThanOrEqual(window.innerHeight - (window.innerWidth <= 760 ? 96 : 108));
    expect(player.classList.contains(mode)).toBe(true);
    expect(document.getElementById('purplewave-youtube-player')).not.toBeNull();
  });

  it('releases capture and all active drag state on unmount', () => {
    const { unmount } = render(<Harness />);
    beginAndMove();
    const panel = screen.getByLabelText('YouTube player');
    unmount();
    expect(panel.classList.contains('is-dragging')).toBe(false);
    expect(HTMLElement.prototype.releasePointerCapture).toHaveBeenCalledWith(1);
  });
});

// Regression coverage for D1 (#36): on phones the rendered playback bar is 100px tall, not the
// 76px the clamp used to assume, so the dock covered Play/Next outside Home.
describe('YoutubeDock phone playback bar clearance', () => {
  let barHeight;
  beforeEach(() => {
    barHeight = 100;
    const base = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function () {
      if (this.dataset?.testid !== 'playback-bar') return base.call(this);
      const top = window.innerHeight - barHeight;
      return { left: 0, top, width: window.innerWidth, height: barHeight, right: window.innerWidth, bottom: window.innerHeight, x: 0, y: top, toJSON() {} };
    };
  });

  const phones = [[375, 812], [390, 844]];
  const views = ['Explore', 'Search', 'Library', 'Liked Songs'];
  const cases = phones.flatMap(([width, height]) => views.map(view => [width, height, view]));

  it.each(cases)('at %ix%i on %s keeps the dock 20px above the rendered playback bar', async (width, height, view) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
    render(<Harness view={view} />);
    const shell = document.querySelector('.app-shell');
    const panel = screen.getByLabelText('YouTube player');
    const bar = () => screen.getByTestId('playback-bar').getBoundingClientRect();

    // The default (not user-placed) phone position is driven by this variable in styles.css.
    expect(shell.style.getPropertyValue('--pw-dock-bar-clearance')).toBe('120px');

    beginAndMove({ startX: 250, startY: 160, endX: width + 200, endY: height + 200 });
    pointer(window, 'pointerup', { clientX: width + 200, clientY: height + 200 });
    await waitFor(() => expect(readDock().top).toBe(height - 190 - 120));
    expect(intersects(panel.getBoundingClientRect(), bar())).toBe(false);
    expect(bar().top - panel.getBoundingClientRect().bottom).toBe(20);

    // A taller bar (for example a wrapped title) is re-measured on resize and still cleared.
    barHeight = 130;
    fireEvent(window, new Event('resize'));
    await waitFor(() => expect(shell.style.getPropertyValue('--pw-dock-bar-clearance')).toBe('150px'));
    await waitFor(() => expect(readDock().top).toBe(height - 190 - 150));
    expect(intersects(panel.getBoundingClientRect(), bar())).toBe(false);
  });

  it('preserves a user-selected phone position that already clears the playback bar', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 812 });
    render(<Harness view="Explore" initial={{ left: 40, top: 300, hidden: false, side: 'right' }} />);
    fireEvent(window, new Event('resize'));
    fireEvent(window, new Event('orientationchange'));
    expect(readDock()).toMatchObject({ left: 40, top: 300, hidden: false });
    expect(JSON.parse(localStorage.getItem('pw-youtube-dock-v1'))).toMatchObject({ left: 40, top: 300 });
  });

  it('uses the measured clearance for the default tablet position, which Watch video relies on', async () => {
    // jsdom does not apply media queries, so guard the stylesheet rule that reads the variable.
    const css = (await import('node:fs')).readFileSync('src/styles.css', 'utf8');
    const tablet = css.split('@media (min-width: 761px) and (max-width: 1100px) {')[1];
    expect(tablet).toMatch(/\.youtube-player-panel \{[^}]*bottom: var\(--pw-dock-bar-clearance, 108px\)/);
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1024 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 768 });
    barHeight = 88;
    render(<Harness view="Explore" initial={{ left: null, top: null, hidden: false, side: 'right' }} initialMode="watch" />);
    expect(document.querySelector('.app-shell').style.getPropertyValue('--pw-dock-bar-clearance')).toBe('108px');
  });

  it('anchors the Now Playing dock to the measured clearance without moving its top edge', async () => {
    // jsdom does not apply this stylesheet, so guard the rule itself (#36: it used a fixed 96px,
    // 4px inside the 100px phone bar). Both max-heights must subtract the same clearance.
    const css = (await import('node:fs')).readFileSync('src/styles.css', 'utf8');
    const rule = css.split('.app-shell[data-player-expanded="true"] .youtube-player-panel {')[1].split('}')[0];
    const clearance = 'var(--pw-dock-bar-clearance, calc(96px + env(safe-area-inset-bottom)))';
    expect(rule).toContain(`bottom: ${clearance} !important`);
    expect(rule).toContain(`max-height: calc(var(--pw-expanded-dock-cap, 310px) - ${clearance} - 16px) !important`);
    const embed = css.split('.app-shell[data-player-expanded="true"] .youtube-player-panel .youtube-embed {')[1].split('}')[0];
    expect(embed).toContain(`max-height: calc(var(--pw-expanded-dock-cap, 310px) - ${clearance} - 70px) !important`);
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 812 });
    render(<Harness view="Explore" expanded initial={{ left: null, top: null, hidden: false, side: 'right' }} />);
    expect(document.querySelector('.app-shell').style.getPropertyValue('--pw-dock-bar-clearance')).toBe('120px');
  });

  it('keeps Now Playing controls clear of the dock on short phones, tablets and playback errors', async () => {
    // jsdom does not apply this stylesheet, so guard the rules (#36). Browser geometry is in the PR.
    const css = (await import('node:fs')).readFileSync('src/styles.css', 'utf8');
    const block = (selector, from = 0) => css.slice(css.indexOf(`${selector} {`, from)).split('}')[0];
    const portrait = css.indexOf('@media (max-width: 760px) and (orientation: portrait) {');
    expect(portrait).toBeGreaterThan(-1);
    // Short portrait phones: artwork height may shrink so the controls stay above the dock reserve.
    const art = block('.app-shell[data-player-expanded="true"] .mobile-player-overlay .expanded-art', portrait);
    expect(art).toContain('flex: 0 1 auto !important');
    expect(art).toContain('height: min(58vw, 245px) !important');
    expect(art).toContain('aspect-ratio: 1 / 1 !important');
    // Tablets/1024px: the volume row is centred like the controls instead of sliding under the dock.
    expect(css).toMatch(/@media \(min-width: 761px\) and \(max-width: 1100px\) \{\s*\.app-shell\[data-player-expanded="true"\] \.mobile-player-overlay \.expanded-volume \{ align-self: center !important; \}/);
    // Playback errors scroll inside the dock; the panel itself must not clip its outside drag handle.
    const message = block('.app-shell[data-player-expanded="true"] .youtube-player-panel .youtube-player-message');
    expect(message).toContain('min-height: 0');
    expect(message).toContain('overflow-y: auto');
    const panel = css.split('.app-shell[data-player-expanded="true"] .youtube-player-panel {')[1].split('}')[0];
    expect(panel).not.toMatch(/overflow/);
  });

  it('keeps the desktop clearance at the rendered 88px bar plus 20px', async () => {
    barHeight = 88;
    render(<Harness view="Explore" />);
    expect(document.querySelector('.app-shell').style.getPropertyValue('--pw-dock-bar-clearance')).toBe('108px');
    beginAndMove({ startX: 250, startY: 160, endX: 1000, endY: 900 });
    pointer(window, 'pointerup', { clientX: 1000, clientY: 900 });
    await waitFor(() => expect(readDock()).toMatchObject({ left: 540, top: 402 }));
  });
});

// jsdom: geometry comes from the mocked layout above, not from the stylesheet. Rendered geometry and
// hit-testing in Chromium are covered separately (see the PR's browser report).
describe('YoutubeDock protected regions (#36)', () => {
  const setViewport = (width, height) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
  };
  const shellOf = () => document.querySelector('.app-shell');
  const panelRect = () => document.querySelector('.youtube-player-panel').getBoundingClientRect();
  const stack = [[375, 667], [375, 812], [390, 844], [768, 1024], [820, 1180], [1024, 768], [1180, 820], [1280, 800]];
  const side = [[667, 375], [812, 375]];

  for (const [width, height] of stack) for (const mode of ['compact', 'watch']) {
    it(`lets the dock be dragged to the top but not over the playback bar at ${width}×${height} (${mode})`, async () => {
      setViewport(width, height);
      render(<Harness view="Search" initialMode={mode} />);
      beginAndMove({ startX: 250, startY: 160, endX: 250, endY: -400 });
      pointer(window, 'pointerup', { clientX: 250, clientY: -400 });
      const bar = screen.getByTestId('playback-bar').getBoundingClientRect();
      await waitFor(() => expect(readDock().top).toBe(8));
      expect(shellOf().dataset.dockLayout).toBe('stack');
      expect(intersects(panelRect(), bar)).toBe(false);
      // A dock the user has placed floats over the page: no space is kept for it.
      await waitFor(() => expect(shellOf().style.getPropertyValue('--pw-dock-scroll-reserve')).toBe('0px'));
    });
  }

  for (const [width, height] of side) for (const expanded of [false, true]) for (const mode of ['compact', 'watch']) {
    it(`starts the dock in its own column, then lets it move, at ${width}×${height} landscape (${expanded ? 'Now Playing' : 'Search'}, ${mode})`, async () => {
      setViewport(width, height);
      render(<Harness view="Search" expanded={expanded} initialMode={mode} initial={defaultDock} />);
      await waitFor(() => expect(readDock().left).not.toBeNull());
      const panel = document.querySelector('.youtube-player-panel');
      expect(shellOf().dataset.dockLayout).toBe('side');
      expect(readDock().left).toBe(width - panel.offsetWidth - 8);
      expect(shellOf().style.getPropertyValue('--pw-dock-side-reserve')).toBe(`${panel.offsetWidth + 16}px`);
      // Now Playing covers the playback bar, so the dock may use that space there.
      if (!expanded) expect(intersects(panelRect(), screen.getByTestId('playback-bar').getBoundingClientRect())).toBe(false);
      beginAndMove({ startX: width - 100, startY: 100, endX: 20, endY: 60 });
      pointer(window, 'pointerup', { clientX: 20, clientY: 60 });
      await waitFor(() => expect(readDock().left).toBeLessThan(width - panel.offsetWidth - 8));
      await waitFor(() => expect(shellOf().style.getPropertyValue('--pw-dock-side-reserve')).toBe('0px'));
    });
  }

  it('puts a never-moved dock back in its column when an automatic position was saved', async () => {
    setViewport(734, 343);
    render(<Harness view="Search" initial={{ left: 8, top: 9, hidden: false, side: 'right' }} />);
    const panel = document.querySelector('.youtube-player-panel');
    await waitFor(() => expect(readDock().left).toBe(734 - panel.offsetWidth - 8));
  });

  it('returns a never-moved dock to its default place after rotating back to portrait', async () => {
    setViewport(844, 390);
    render(<Harness view="Search" initial={defaultDock} />);
    await waitFor(() => expect(readDock().left).not.toBeNull());
    setViewport(390, 844);
    fireEvent(window, new Event('orientationchange'));
    await waitFor(() => expect(readDock()).toMatchObject({ left: null, top: null }));
  });

  it('keeps swipe-away to the right edge working in the landscape column', async () => {
    setViewport(667, 375);
    render(<Harness view="Search" initial={defaultDock} />);
    await waitFor(() => expect(readDock().left).not.toBeNull());
    beginAndMove({ startX: 500, startY: 100, endX: 660, endY: 105 });
    pointer(window, 'pointerup', { clientX: 660, clientY: 105 });
    await waitFor(() => expect(readDock()).toMatchObject({ hidden: true, side: 'right' }));
    expect(shellOf().style.getPropertyValue('--pw-dock-side-reserve')).toBe('0px');
  });

  it('keeps the same YouTube iframe host node across rotation, mode and view changes', async () => {
    setViewport(390, 844);
    const { rerender } = render(<Harness view="Search" />);
    const host = document.getElementById('purplewave-youtube-player');
    setViewport(844, 390);
    fireEvent(window, new Event('orientationchange'));
    fireEvent.click(screen.getByRole('button', { name: 'Watch video' }));
    rerender(<Harness view="Search" expanded />);
    await waitFor(() => expect(shellOf().dataset.dockLayout).toBe('side'));
    expect(document.getElementById('purplewave-youtube-player')).toBe(host);
  });
});

describe('Now Playing reserve follows the measured dock (#36 artwork)', () => {
  it('reserves bar clearance + measured dock height, falls back to the cap, and frees the space when hidden', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 667 });
    const reserve = () => document.querySelector('.app-shell').style.getPropertyValue('--pw-expanded-dock-reserve');
    const descriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
    let height = 0;
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get() { return this.id === 'youtube-player-panel' ? height : 0; } });
    try {
      const { rerender } = render(<Harness view="Explore" expanded />);
      // Unmeasured dock: keep the old cap so nothing is under-reserved.
      expect(reserve()).toBe('300px');
      height = 132;
      rerender(<Harness view="Explore" expanded initialMode="watch" />);
      fireEvent(window, new Event('resize'));
      const clearance = () => parseFloat(document.querySelector('.app-shell').style.getPropertyValue('--pw-dock-bar-clearance'));
      await waitFor(() => expect(reserve()).toBe(`${clearance() + 132 + 12}px`));
      fireEvent.keyDown(screen.getByRole('button', { name: /drag youtube player/i }), { key: 'h' });
      await waitFor(() => expect(reserve()).toBe(`${clearance() + 8}px`));
    } finally {
      if (descriptor) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', descriptor); else delete HTMLElement.prototype.offsetHeight;
    }
  });
});

describe('saved dock position after a transient layout change (#36)', () => {
  it('returns to the chosen position once a temporarily shorter viewport is restored', async () => {
    const height = value => Object.defineProperty(window, 'innerHeight', { configurable: true, value });
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    height(844);
    render(<Harness view="Search" initial={{ left: 40, top: 500, requestedLeft: 40, requestedTop: 500, hidden: false, side: 'left' }} />);
    height(500);
    fireEvent(window, new Event('resize'));
    await waitFor(() => expect(readDock().top).toBeLessThan(500));
    height(844);
    fireEvent(window, new Event('resize'));
    await waitFor(() => expect(readDock().top).toBe(500));
  });
});

describe('on-screen keyboard (#36)', () => {
  it('does not push the dock over the focused search box when the viewport shrinks for the keyboard', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 667 });
    render(<Harness view="Search" initialMode="watch" initial={{ left: 20, top: 300, requestedLeft: 20, requestedTop: 300, hidden: false, side: 'left' }} />);
    await waitFor(() => expect(readDock().top).toBe(300));
    const input = document.createElement('input');
    document.querySelector('.topbar').append(input);
    input.focus();
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 360 }); // keyboard open
    fireEvent(window, new Event('resize'));
    expect(readDock().top).toBe(300);
    input.blur();
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 667 }); // keyboard closed
    fireEvent(window, new Event('resize'));
    await waitFor(() => expect(readDock().top).toBe(300));
  });
});

// Regression coverage for D3 (#38): a mouse swipe-away ends with a trailing click on the handle,
// which used to restore the dock it had just hidden.
describe('YoutubeDock trailing click after a drag', () => {
  const handle = () => screen.getByRole('button', { name: /drag youtube player|bring youtube player back/i });
  // A real mouse/touch click has detail >= 1; keyboard and programmatic clicks have detail 0.
  const pointerClick = () => fireEvent.click(handle(), { detail: 1 });
  const mouseSwipeLeft = () => {
    beginAndMove({ pointerType: 'mouse', startX: 250, startY: 160, endX: -20, endY: 162 });
    pointer(window, 'pointerup', { pointerType: 'mouse', clientX: -20, clientY: 162 });
  };

  it('keeps a mouse swipe-away hidden after the trailing click', async () => {
    render(<Harness />);
    mouseSwipeLeft();
    await waitFor(() => expect(readDock()).toMatchObject({ hidden: true, side: 'left' }));
    pointerClick();
    expect(readDock()).toMatchObject({ hidden: true, side: 'left' });
  });

  it('still restores the hidden dock on an ordinary click afterwards', async () => {
    render(<Harness />);
    mouseSwipeLeft();
    await waitFor(() => expect(readDock().hidden).toBe(true));
    pointerClick();
    pointer(handle(), 'pointerdown', { pointerType: 'mouse', clientX: 10, clientY: 160 });
    pointer(window, 'pointerup', { pointerType: 'mouse', clientX: 10, clientY: 160 });
    pointerClick();
    await waitFor(() => expect(readDock().hidden).toBe(false));
  });

  it('does not treat a simple click with a few pixels of jitter as a drag', async () => {
    const diagnostics = { record: vi.fn() };
    render(<Harness diagnostics={diagnostics} />);
    pointer(handle(), 'pointerdown', { pointerType: 'mouse', clientX: 250, clientY: 160 });
    pointer(window, 'pointermove', { pointerType: 'mouse', clientX: 252, clientY: 161 });
    pointer(window, 'pointerup', { pointerType: 'mouse', clientX: 252, clientY: 161 });
    pointerClick();
    expect(readDock()).toMatchObject({ left: 200, top: 120, hidden: false });
    expect(diagnostics.record.mock.calls.map(call => call[1])).not.toContain('drag-commit');
    // No suppression was armed: hiding with the keyboard and clicking restores at once.
    fireEvent.keyDown(handle(), { key: 'h' });
    await waitFor(() => expect(readDock().hidden).toBe(true));
    pointerClick();
    await waitFor(() => expect(readDock().hidden).toBe(false));
  });

  it('restores from the keyboard even when a swipe-away was not followed by a click', async () => {
    render(<Harness />);
    mouseSwipeLeft(); // released off the handle, so the browser sends no click
    await waitFor(() => expect(readDock().hidden).toBe(true));
    fireEvent.click(handle(), { detail: 0 }); // Enter/Space on the focused edge handle
    await waitFor(() => expect(readDock().hidden).toBe(false));
  });

  const interruptions = [
    ['pointer cancellation', () => pointer(window, 'pointercancel', { pointerType: 'mouse', clientX: 120, clientY: 162 })],
    ['window blur', () => fireEvent(window, new Event('blur'))],
    ['lost pointer capture', () => pointer(window, 'lostpointercapture', { pointerType: 'mouse', clientX: 120, clientY: 162 })],
  ];
  it.each(interruptions)('leaves no stale suppression after %s', async (_name, interrupt) => {
    render(<Harness />);
    mouseSwipeLeft(); // arms suppression; no trailing click arrives
    await waitFor(() => expect(readDock().hidden).toBe(true));
    beginAndMove({ pointerType: 'mouse', startX: 10, startY: 160, endX: 120, endY: 162 });
    interrupt();
    await waitFor(() => expect(readDock().hidden).toBe(false));
    fireEvent.keyDown(handle(), { key: 'h' });
    await waitFor(() => expect(readDock().hidden).toBe(true));
    pointerClick();
    await waitFor(() => expect(readDock().hidden).toBe(false));
  });
});

describe('YoutubeDock free placement', () => {
  it.each([['Home', false], ['Search', false], ['Home', true]])('stays where it is dropped on %s (Now Playing: %s)', async (view, expanded) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1900 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 900 });
    render(<Harness view={view} expanded={expanded} initial={{ left: 1600, top: 600, hidden: false, side: 'right' }} />);
    beginAndMove({ startX: 1610, startY: 610, endX: 710, endY: 310 });
    pointer(window, 'pointerup', { clientX: 710, clientY: 310 });
    await waitFor(() => expect(readDock()).toMatchObject({ left: 700, top: 300 }));
  });

  it('keeps the drag position in charge over the view anchors', async () => {
    const css = (await import('node:fs')).readFileSync('src/styles.css', 'utf8');
    expect(css).toMatch(/\.app-shell \.youtube-player-panel\.is-dragging \{[^}]*left: var\(--pw-drag-left\) !important;/);
    expect(css).not.toContain('--pw-home-dock-zone');
  });
});

describe('YoutubeDock fixes from the 13 Dec iOS recording', () => {
  const stylesheet = async () => (await import('node:fs')).readFileSync('src/styles.css', 'utf8');

  it('keeps the hidden tab inside the 16px page margin', async () => {
    const css = await stylesheet();
    expect(css).toMatch(/\.dock-hidden-left:not\(\.is-dragging\) \{[^}]*left: var\(--pw-safe-left, 0px\) !important;[^}]*translateX\(calc\(-100% \+ 14px\)\) !important;/);
    expect(css).toMatch(/\.dock-hidden-right:not\(\.is-dragging\) \{[^}]*right: var\(--pw-safe-right, 0px\) !important;[^}]*translateX\(calc\(100% - 14px\)\) !important;/);
  });

  it('uses 16px text in fields on phones so iOS does not zoom on focus', async () => {
    expect(await stylesheet()).toMatch(/@media \(max-width: 760px\), \(pointer: coarse\) \{\s*\.search-box input, \.login-form input \{ font-size: 16px; \}/);
  });
});

// Phase D.2: in landscape Now Playing the dock must stay below the overlay's Like and Queue buttons.
describe('landscape Now Playing minimum top', () => {
  const size = (width, height) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
  };
  const topDock = { left: 300, top: 9, requestedLeft: 300, requestedTop: 9, hidden: false, side: 'right' };

  it('moves a dock placed at the top down to 56px while Now Playing is open, and back after', async () => {
    size(734, 343);
    const { rerender } = render(<Harness view="Explore" initial={topDock} />);
    await waitFor(() => expect(readDock().top).toBe(9));
    rerender(<Harness view="Explore" initial={topDock} expanded />);
    await waitFor(() => expect(readDock().top).toBe(56));
    rerender(<Harness view="Explore" initial={topDock} />);
    await waitFor(() => expect(readDock().top).toBe(9));
  });

  it('keeps the 8px minimum in portrait Now Playing', async () => {
    size(390, 844);
    render(<Harness view="Explore" initial={topDock} expanded />);
    await waitFor(() => expect(readDock().top).toBe(9));
  });
});

describe('dock box published for the YouTube video prompt (Phase D.3 4.2)', () => {
  const shell = () => document.querySelector('.app-shell');
  const box = () => Object.fromEntries(['left', 'top', 'right', 'bottom'].map(side => [side, shell().style.getPropertyValue(`--pw-dock-box-${side}`)]));

  it('marks a dock in its default place as default, with its measured box', () => {
    render(<Harness initial={defaultDock} />);
    expect(shell().dataset.dockPlacement).toBe('default');
    expect(box()).toEqual({ left: '200px', top: '120px', right: '452px', bottom: '310px' });
  });

  it('follows a drag: placement becomes moved and the box is the dropped position', async () => {
    render(<Harness />);
    expect(shell().dataset.dockPlacement).toBe('default');
    beginAndMove();
    pointer(window, 'pointerup', { clientX: 315, clientY: 225 });
    await waitFor(() => expect(shell().dataset.dockPlacement).toBe('moved'));
    expect(box()).toEqual({ left: '265px', top: '185px', right: '517px', bottom: '375px' });
    // Further moves (keyboard) keep it current.
    fireEvent.keyDown(screen.getByRole('button', { name: /drag youtube player/i }), { key: 'ArrowLeft' });
    await waitFor(() => expect(readDock().left).not.toBe(265));
    expect(box().left).toBe(`${readDock().left}px`);
  });

  it('follows a resize: Watch video and Compact change the box size', async () => {
    render(<Harness />);
    beginAndMove();
    pointer(window, 'pointerup', { clientX: 315, clientY: 225 });
    await waitFor(() => expect(shell().dataset.dockPlacement).toBe('moved'));
    fireEvent.click(screen.getByRole('button', { name: 'Watch video' }));
    await waitFor(() => expect(box().right).toBe(`${readDock().left + 394}px`));
    expect(box().bottom).toBe(`${readDock().top + 260}px`);
    fireEvent.click(screen.getByRole('button', { name: 'Compact' }));
    await waitFor(() => expect(box().right).toBe(`${readDock().left + 252}px`));
    expect(box().bottom).toBe(`${readDock().top + 190}px`);
  });

  it('marks a swiped-away dock as hidden, and moved again once restored', async () => {
    render(<Harness />);
    beginAndMove({ startX: 250, startY: 160, endX: -20, endY: 162 });
    pointer(window, 'pointerup', { clientX: -20, clientY: 162 });
    await waitFor(() => expect(shell().dataset.dockPlacement).toBe('hidden'));
    fireEvent.click(screen.getByRole('button', { name: /bring youtube player back/i }));
    await waitFor(() => expect(shell().dataset.dockPlacement).not.toBe('hidden'));
  });
});
