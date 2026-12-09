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
 * Resolve the end of the real UI drag. Normal releases keep the exact
 * pointer-selected position. Hiding is reserved for an intentional horizontal
 * swipe that finishes against the corresponding viewport edge.
 */
export function resolveYoutubeDockDragEnd(drag, event, rect, viewport, panelSize) {
  if (!isYoutubeDockPointerMatch(drag, event)) return { action: 'ignore' };
  if (event.canceled) return { action: 'cancel' };

  const dx = event.clientX - drag.startX;
  const dy = event.clientY - drag.startY;
  if (!drag.moved) {
    return drag.hiddenAtStart ? { action: 'restore' } : { action: 'unchanged' };
  }

  const position = clampYoutubeDockPosition(
    drag.left + dx,
    drag.top + dy,
    panelSize.width,
    panelSize.height,
    viewport.width,
    viewport.height
  );
  const horizontalSwipe = Math.abs(dx) > 85 && Math.abs(dx) > Math.abs(dy) * 1.2;
  const atLeftEdge = position.left <= 24;
  const atRightEdge = position.left + panelSize.width >= viewport.width - 24;

  if (horizontalSwipe && ((dx < 0 && atLeftEdge) || (dx > 0 && atRightEdge))) {
    return { action: 'hide', side: dx < 0 ? 'left' : 'right' };
  }

  const side = position.left + panelSize.width / 2 < viewport.width / 2 ? 'left' : 'right';
  return { action: 'commit', side, ...position };
}
