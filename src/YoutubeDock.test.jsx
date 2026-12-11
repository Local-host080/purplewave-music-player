import React, { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import YoutubeDock from './YoutubeDock.jsx';

const initialDock = { left: 200, top: 120, hidden: false, side: 'right' };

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
      const header = window.innerWidth <= 760 ? 142 : 105;
      const zone = parseFloat(shell?.style.getPropertyValue('--pw-home-dock-zone')) || 202;
      return rect(0, header + zone + 16, window.innerWidth, window.innerHeight);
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

  it.each([
    ['phone', 390, 844],
    ['tablet portrait', 820, 1180],
    ['tablet landscape', 1180, 820],
    ['desktop', 1440, 900],
  ])('keeps the Home player shelf clear of hero and cards on %s', async (_label, width, height) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
    render(<Harness initial={{ left: null, top: null, hidden: false, side: 'right' }} view="Home" />);
    const player = screen.getByLabelText('YouTube player');
    expect(intersects(player.getBoundingClientRect(), screen.getByTestId('home-hero').getBoundingClientRect())).toBe(false);
    expect(intersects(player.getBoundingClientRect(), screen.getByTestId('home-cards').getBoundingClientRect())).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Watch video' }));
    beginAndMove({ startX: 250, startY: 160, endX: 300, endY: 210 });
    pointer(window, 'pointerup', { clientX: 300, clientY: 210 });
    await waitFor(() => expect(readDock().left).not.toBeNull());
    expect(intersects(player.getBoundingClientRect(), screen.getByTestId('home-hero').getBoundingClientRect())).toBe(false);
    expect(intersects(player.getBoundingClientRect(), screen.getByTestId('home-cards').getBoundingClientRect())).toBe(false);
  });

  it.each([
    ['phone', 390, 844],
    ['tablet portrait', 820, 1180],
    ['tablet landscape', 1180, 820],
    ['desktop', 1440, 900],
  ])('keeps Now Playing controls and playback bar clear on %s in Compact and Watch Video', async (_label, width, height) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
    render(<Harness view="Home" expanded initial={{ left: 100, top: 200, hidden: false, side: 'right' }} />);
    const panel = screen.getByLabelText('YouTube player');
    for (const mode of ['compact', 'watch']) {
      if (mode === 'watch') fireEvent.click(screen.getByRole('button', { name: 'Watch video' }));
      for (const region of ['now-playing-art', 'now-playing-progress', 'now-playing-controls']) {
        expect(intersects(panel.getBoundingClientRect(), screen.getByTestId(region).getBoundingClientRect())).toBe(false);
      }
      expect(intersects(panel.getBoundingClientRect(), screen.getByTestId('playback-bar').getBoundingClientRect())).toBe(false);
      beginAndMove({ startX: 250, startY: 160, endX: 300, endY: 210 });
      pointer(window, 'pointerup', { clientX: 300, clientY: 210 });
      await waitFor(() => expect(intersects(panel.getBoundingClientRect(), screen.getByTestId('now-playing-protected').getBoundingClientRect())).toBe(false));
      for (const region of ['now-playing-art', 'now-playing-progress', 'now-playing-controls']) {
        expect(intersects(panel.getBoundingClientRect(), screen.getByTestId(region).getBoundingClientRect())).toBe(false);
      }
      expect(intersects(panel.getBoundingClientRect(), screen.getByTestId('playback-bar').getBoundingClientRect())).toBe(false);
    }
  });
});
