import test from 'node:test';
import assert from 'node:assert/strict';
import { getYoutubeDockKeyboardState, isTypingTarget } from './youtubeDockKeyboard.js';

const initial = { left: 500, top: 200, hidden: false, side: 'right' };
const viewport = { width: 1000, height: 800 };
const panel = { width: 250, height: 170 };

test('arrow keys dock to either edge and move vertically within the viewport', () => {
  assert.deepEqual(getYoutubeDockKeyboardState(initial, 'ArrowLeft', viewport, panel), { ...initial, left: 8, side: 'left' });
  assert.deepEqual(getYoutubeDockKeyboardState(initial, 'ArrowRight', viewport, panel), { ...initial, left: 742 });
  assert.equal(getYoutubeDockKeyboardState(initial, 'ArrowUp', viewport, panel).top, 160);
  assert.equal(getYoutubeDockKeyboardState({ ...initial, top: 760 }, 'ArrowDown', viewport, panel).top, 622);
});

test('H hides the dock and unrelated keys do nothing', () => {
  assert.deepEqual(getYoutubeDockKeyboardState(initial, 'h', viewport, panel), { ...initial, hidden: true });
  assert.equal(getYoutubeDockKeyboardState(initial, 'Enter', viewport, panel), null);
});

test('typing and editable targets are recognized for shortcut protection', () => {
  assert.equal(isTypingTarget({ closest: selector => selector.includes('input') ? {} : null }), true);
  assert.equal(isTypingTarget({ closest: () => null }), false);
});

test('ArrowDown keeps the dock within the minimum inset on a viewport shorter than the player', () => {
  const shortViewport = { width: 320, height: 140 };
  const shortPanel = { width: 250, height: 170 };
  assert.equal(getYoutubeDockKeyboardState({ ...initial, top: 8 }, 'ArrowDown', shortViewport, shortPanel).top, 8);
});
