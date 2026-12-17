// Phase D.3 4.2: where the different-YouTube-video prompt goes when the user has moved the dock.
// area: the box the prompt may use { left, top, right, bottom } (viewport px; bottom is above the player bar).
// dock: the dock's box. size: the prompt's usual { width, height }.
// Returns { place, left, width, top, bottom, maxHeight } (one of top/bottom is null; bottom is measured from
// viewportHeight), or null to keep the usual CSS placement: when that place is already clear of the dock,
// and as the fallback when nothing fits (the prompt then sits over the dock, still usable).
export const PROMPT_GAP = 12;
export const MIN_PROMPT_WIDTH = 240;

export function choosePromptPlacement(area, dock, size, viewportHeight) {
  if (![area.left, area.top, area.right, area.bottom, size.width, size.height, viewportHeight].every(Number.isFinite)) return null;
  const hasDock = dock && [dock.left, dock.top, dock.right, dock.bottom].every(Number.isFinite) && dock.right > dock.left && dock.bottom > dock.top;
  const width = Math.min(size.width, area.right - area.left);
  const height = size.height;
  const bottomTop = area.bottom - height;
  const options = [
    { place: 'usual', left: area.left, top: bottomTop, width, anchor: 'bottom' },
  ];
  if (hasDock) options.push(
    { left: area.left, top: bottomTop, width: Math.min(width, dock.left - PROMPT_GAP - area.left), anchor: 'bottom', place: 'left-of-dock' },
    { left: dock.right + PROMPT_GAP, top: bottomTop, width: Math.min(width, area.right - dock.right - PROMPT_GAP), anchor: 'bottom', place: 'right-of-dock' },
    { left: area.left, top: dock.top - PROMPT_GAP - height, width, anchor: 'top', place: 'above-dock' },
    // Below the dock is never needed: wherever it would fit, the usual place (lower still) is already clear.
  );
  const fits = o => o.width >= Math.min(MIN_PROMPT_WIDTH, width) && o.left >= area.left && o.left + o.width <= area.right
    && o.top >= area.top && o.top + height <= area.bottom;
  const clear = o => !hasDock || o.left + o.width <= dock.left || o.left >= dock.right || o.top + height <= dock.top || o.top >= dock.bottom;
  const choice = options.find(o => fits(o) && clear(o));
  if (!choice || choice.place === 'usual') return null;
  return choice.anchor === 'bottom'
    ? { place: choice.place, left: choice.left, width: choice.width, top: null, bottom: viewportHeight - area.bottom, maxHeight: area.bottom - area.top }
    : { place: choice.place, left: choice.left, width: choice.width, top: choice.top, bottom: null, maxHeight: area.bottom - choice.top };
}
