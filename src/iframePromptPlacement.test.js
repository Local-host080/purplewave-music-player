import test from 'node:test';
import assert from 'node:assert/strict';
import { choosePromptPlacement, MIN_PROMPT_WIDTH } from './iframePromptPlacement.js';

// Viewport sizes from the Playwright device profiles; prompt 340x145 as measured there.
const views = {
  'iphone-se': { w: 320, h: 568, left: 16, bar: 104, dock: [238, 254] },
  'iphone-15': { w: 393, h: 659, left: 16, bar: 104, dock: [238, 254] },
  'iphone-15-landscape': { w: 734, h: 343, left: 16, bar: 104, dock: [264, 214] },
  ipad: { w: 810, h: 1080, left: 231, bar: 92, dock: [238, 262] },
  'android-pixel7': { w: 412, h: 839, left: 16, bar: 104, dock: [238, 254] },
  laptop: { w: 1366, h: 768, left: 264, bar: 92, dock: [238, 262] },
};
const setup = v => {
  const area = { left: v.left, top: 16, right: v.w - 16, bottom: v.h - v.bar - 4 };
  const size = { width: Math.min(340, v.w - 32), height: 145 };
  // The dock clamped to each corner the user can drag it to (8px from the edges, above the bar).
  const [dw, dh] = v.dock;
  const corner = (x, y) => {
    const left = x === 'left' ? 8 : v.w - dw - 8, top = y === 'top' ? 8 : v.h - v.bar - dh;
    return { left, top, right: left + dw, bottom: top + dh };
  };
  return { area, size, corner };
};
// The rectangle the prompt occupies for a placement (null: the usual place).
const box = (p, area, size, vh) => {
  if (!p) return { left: area.left, top: area.bottom - size.height, right: area.left + Math.min(size.width, area.right - area.left), bottom: area.bottom };
  const top = p.top !== null ? p.top : vh - p.bottom - size.height;
  return { left: p.left, top, right: p.left + p.width, bottom: top + size.height };
};
const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

for (const [name, v] of Object.entries(views)) {
  test(`${name}: the prompt is clear of the dock in all four corners where the screen has room, and stays inside the safe area`, () => {
    const { area, size, corner } = setup(v);
    const outcomes = {};
    for (const y of ['top', 'bottom']) for (const x of ['left', 'right']) {
      const dock = corner(x, y);
      const p = choosePromptPlacement(area, dock, size, v.h);
      const b = box(p, area, size, v.h);
      // Always within the area it may use, and at least the minimum width.
      assert.ok(b.left >= area.left && b.right <= area.right && b.top >= area.top && b.bottom <= area.bottom + 0.5, `${x}-${y} inside`);
      assert.ok(b.right - b.left >= Math.min(MIN_PROMPT_WIDTH, size.width), `${x}-${y} width`);
      outcomes[`${y}-${x}`] = overlaps(b, dock) ? 'over-dock' : (p?.place || 'usual');
    }
    assert.deepEqual(Object.values(outcomes).filter(o => o === 'over-dock'), [], JSON.stringify(outcomes));
  });
}

test('keeps the usual placement when that is already clear of the dock', () => {
  const { area, size, corner } = setup(views.laptop);
  assert.equal(choosePromptPlacement(area, corner('right', 'bottom'), size, 768), null);
  assert.equal(choosePromptPlacement(area, corner('left', 'top'), size, 768), null);
});

test('moves beside, above or below the dock when it sits in the usual place', () => {
  const { area, size } = setup(views.laptop);
  // Dock over the usual place at the bottom left: the prompt goes to its right.
  const bottomLeft = { left: 250, top: 420, right: 488, bottom: 672 };
  assert.deepEqual(choosePromptPlacement(area, bottomLeft, size, 768), { place: 'right-of-dock', left: 500, width: 340, top: null, bottom: 96, maxHeight: 656 });
  // Narrow phone, dock at the bottom: no room beside it, so above it.
  const phone = setup(views['iphone-15']);
  const dock = { left: 8, top: 301, right: 246, bottom: 555 };
  assert.deepEqual(choosePromptPlacement(phone.area, dock, phone.size, 659), { place: 'above-dock', left: 16, width: 340, top: 144, bottom: null, maxHeight: 407 });
  // A dock higher up leaves the usual place clear.
  const midDock = { left: 8, top: 100, right: 246, bottom: 400 };
  assert.equal(choosePromptPlacement(phone.area, midDock, phone.size, 659), null); // usual place (400..551) clear
});

test('falls back to the usual placement when nothing fits, and on unusable input', () => {
  const area = { left: 16, top: 16, right: 304, bottom: 300 };
  const dock = { left: 8, top: 10, right: 312, bottom: 300 }; // the dock fills the screen
  assert.equal(choosePromptPlacement(area, dock, { width: 288, height: 145 }, 400), null);
  assert.equal(choosePromptPlacement(area, { left: NaN, top: 0, right: 0, bottom: 0 }, { width: 288, height: 145 }, 400), null);
  assert.equal(choosePromptPlacement({ ...area, left: NaN }, dock, { width: 288, height: 145 }, 400), null);
});
