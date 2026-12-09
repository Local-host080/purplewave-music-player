import test from 'node:test';
import assert from 'node:assert/strict';
import { clampYoutubeDockPosition, isYoutubeDockPointerMatch, resolveYoutubeDockDragEnd } from './youtubeDockDrag.js';

const drag = (overrides = {}) => ({
  pointerId: 7, startX: 100, startY: 100, left: 50, top: 50,
  moved: true, hiddenAtStart: false, ...overrides,
});
const viewport = { width: 800, height: 600 };
const size = { width: 200, height: 120 };

test('a normal drag commits the exact free position instead of snapping to an edge', () => {
  assert.deepEqual(resolveYoutubeDockDragEnd(drag(), {
    pointerId: 7, clientX: 140, clientY: 130,
  }, { left: 90, top: 80 }, viewport, size), {
    action: 'commit', side: 'left', left: 90, top: 80,
  });
});

test('the measured release rectangle is authoritative over pointer-delta estimates', () => {
  assert.deepEqual(resolveYoutubeDockDragEnd(drag(), {
    pointerId: 7, clientX: 140, clientY: 130,
  }, { left: 126, top: 94 }, viewport, size), {
    action: 'commit', side: 'left', left: 126, top: 94,
  });
});

test('a deliberate horizontal swipe hides only when released against that viewport edge', () => {
  assert.deepEqual(resolveYoutubeDockDragEnd(drag({ left: 20 }), {
    pointerId: 7, clientX: -20, clientY: 105,
  }, { left: 8, top: 55 }, viewport, size), {
    action: 'hide', side: 'left',
  });
  assert.deepEqual(resolveYoutubeDockDragEnd(drag({ left: 600 }), {
    pointerId: 7, clientX: 220, clientY: 105,
  }, { left: 592, top: 55 }, viewport, size), {
    action: 'hide', side: 'right',
  });
});

test('a long horizontal move away from the edge remains at the user-selected position', () => {
  assert.deepEqual(resolveYoutubeDockDragEnd(drag({ left: 250 }), {
    pointerId: 7, clientX: 220, clientY: 105,
  }, { left: 370, top: 55 }, viewport, size), {
    action: 'commit', side: 'right', left: 370, top: 55,
  });
});

test('cancelled pointer gestures do not commit, hide, or restore', () => {
  assert.deepEqual(resolveYoutubeDockDragEnd(drag({ hiddenAtStart: true }), {
    pointerId: 7, clientX: -100, clientY: 100, canceled: true,
  }, { left: 70, top: 80 }, viewport, size), { action: 'cancel' });
});

test('a tap on the hidden edge handle restores without a drag', () => {
  assert.deepEqual(resolveYoutubeDockDragEnd(drag({ moved: false, hiddenAtStart: true }), {
    pointerId: 7, clientX: 100, clientY: 100,
  }, null, viewport, size), { action: 'restore' });
});

test('foreign pointers cannot end another pointer active drag', () => {
  assert.equal(isYoutubeDockPointerMatch(drag(), { pointerId: 8 }), false);
  assert.deepEqual(resolveYoutubeDockDragEnd(drag(), {
    pointerId: 8, clientX: 500, clientY: 500,
  }, null, viewport, size), { action: 'ignore' });
});

test('clamping retains a minimum inset when the viewport is smaller than the player', () => {
  assert.deepEqual(clampYoutubeDockPosition(-20, 900, 200, 120, 180, 140), { left: 8, top: 12 });
});
