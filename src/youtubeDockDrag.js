export function clampYoutubeDockPosition(left, top, width, height, viewportWidth, viewportHeight) {
  return {
    left: Math.max(8, Math.min(Math.max(8, viewportWidth - width - 8), left)),
    top: Math.max(8, Math.min(Math.max(8, viewportHeight - height - 8), top)),
  };
}

export function isYoutubeDockPointerMatch(drag, event) {
  return Boolean(drag) && (drag.pointerId === undefined || event.pointerId === drag.pointerId);
}

/**
 * Resolve the end of the real UI drag. App.jsx applies the returned state;
 * keeping this decision pure makes the exact production transition testable.
 */
export function resolveYoutubeDockDragEnd(drag, event, rect, viewport, panelSize) {
  if (!isYoutubeDockPointerMatch(drag, event)) return { action: 'ignore' };
  if (event.canceled) return { action: 'cancel' };

  const dx = event.clientX - drag.startX;
  const dy = event.clientY - drag.startY;
  if (drag.moved && rect && Math.abs(dx) > 85 && Math.abs(dx) > Math.abs(dy) * 1.2) {
    return { action: 'hide', side: dx < 0 ? 'left' : 'right' };
  }

  if (drag.moved && rect) {
    const side = rect.left + panelSize.width / 2 < viewport.width / 2 ? 'left' : 'right';
    const left = side === 'left' ? 8 : Math.max(8, viewport.width - panelSize.width - 8);
    return {
      action: 'commit',
      side,
      ...clampYoutubeDockPosition(left, rect.top, panelSize.width, panelSize.height, viewport.width, viewport.height),
    };
  }

  if (drag.hiddenAtStart) return { action: 'restore' };
  return { action: 'unchanged' };
}
