import React, { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import YoutubeDock from './YoutubeDock.jsx';

const initialDock = { left: 200, top: 120, hidden: false, side: 'right' };

function Harness({ initial = initialDock }) {
  const [dock, setDock] = useState(initial);
  const [mode, setMode] = useState('compact');
  return <>
    <output data-testid="dock-state">{JSON.stringify(dock)}</output>
    <output data-testid="mode-state">{mode}</output>
    <YoutubeDock dock={dock} setDock={setDock} mode={mode} setMode={setMode} playerRef={{ current: null }} current={{ id: 'video' }} playing={false} needsUserPlay={false} />
  </>;
}

function pointer(target, type, { pointerId = 1, pointerType = 'touch', clientX = 250, clientY = 160, button = 0 } = {}) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  for (const [key, value] of Object.entries({ pointerId, pointerType, clientX, clientY, button })) {
    Object.defineProperty(event, key, { configurable: true, value });
  }
  fireEvent(target, event);
}

function readDock() { return JSON.parse(screen.getByTestId('dock-state').textContent); }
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
    return { left: 200, top: 120, width: 252, height: 190, right: 452, bottom: 310, x: 200, y: 120, toJSON() {} };
  };
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, get() { return this.classList?.contains('watch') ? 394 : 252; } });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get() { return 190; } });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('YoutubeDock pointer lifecycle', () => {
  it('retains the dropped touch position after release (regression for #33)', async () => {
    render(<Harness />);
    beginAndMove();
    pointer(window, 'pointerup', { clientX: 300, clientY: 210 });
    await waitFor(() => expect(readDock()).toMatchObject({ left: 250, top: 170, hidden: false }));
    expect(screen.getByLabelText('YouTube player').style.getPropertyValue('--pw-dock-left')).toBe('250px');
    expect(screen.getByLabelText('YouTube player').style.getPropertyValue('--pw-dock-top')).toBe('170px');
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
});
