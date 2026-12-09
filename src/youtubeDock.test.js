import test from 'node:test';
import assert from 'node:assert/strict';
import { beginDockDrag, clampDockPosition, endDockDrag, moveDockDrag } from './youtubeDock.js';

const panel = { left: 30, top: 40, width: 200, height: 120 };
const down = (pointerId = 1, x = 50, y = 60) => ({ pointerId, clientX: x, clientY: y, button: 0 });
const up = (pointerId = 1, x = 50, y = 60) => ({ pointerId, clientX: x, clientY: y });

test('drag moves the player and release snaps it to the nearest side', () => {
  const drag = beginDockDrag(null, down(), panel, false);
  const moved = moveDockDrag(drag, up(1, 100, 90), panel, 800, 600);
  assert.deepEqual(moved, { left: 80, top: 70, side: 'left' });
  assert.deepEqual(endDockDrag(drag, up(1, 100, 90), { ...panel, ...moved }, 800, 600), {
    matched: true, left: 8, top: 70, side: 'left', hidden: false,
  });
});

test('swipe hides the player and an edge-handle click can restore it', () => {
  const hiddenDrag = beginDockDrag(null, down(), panel, false);
  const hidden = endDockDrag(hiddenDrag, up(1, -50, 60), panel, 800, 600);
  assert.deepEqual(hidden, { matched: true, hidden: true, side: 'left' });
  const restoreDrag = beginDockDrag(null, down(), panel, true);
  assert.deepEqual(endDockDrag(restoreDrag, up(), panel, 800, 600), { matched: true, hidden: false });
});

test('positions clamp to viewport bounds, including viewports smaller than the panel', () => {
  assert.deepEqual(clampDockPosition(-20, 900, 200, 120, 800, 600), { left: 8, top: 472 });
  assert.deepEqual(clampDockPosition(0, 0, 200, 120, 180, 140), { left: 8, top: 8 });
});

test('second pointers cannot replace or move an active drag', () => {
  const drag = beginDockDrag(null, down(1), panel, false);
  assert.equal(beginDockDrag(drag, down(2, 400, 400), panel, false), drag);
  assert.equal(moveDockDrag(drag, up(2, 500, 500), panel, 800, 600), null);
  assert.equal(endDockDrag(drag, up(2, 500, 500), panel, 800, 600).matched, false);
});

test('pointer cancellation or interruption clears the drag without snapping or hiding', () => {
  const drag = beginDockDrag(null, down(), panel, false);
  assert.deepEqual(endDockDrag(drag, { ...up(1, -100, 60), canceled: true }, panel, 800, 600), { matched: true, canceled: true });
});
