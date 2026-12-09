export function clampDockPosition(left, top, width, height, viewportWidth, viewportHeight) {
  return {
    left: Math.max(8, Math.min(viewportWidth - width - 8, left)),
    top: Math.max(8, Math.min(viewportHeight - Math.min(height, viewportHeight - 16) - 8, top)),
  };
}

export function beginDockDrag(activeDrag, event, rect, hidden) {
  if (activeDrag || (event.button !== undefined && event.button !== 0)) return activeDrag;
  return {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    left: rect.left,
    top: rect.top,
    moved: false,
    hiddenAtStart: hidden,
  };
}

export function moveDockDrag(drag, event, panel, viewportWidth, viewportHeight) {
  if (!drag || (drag.pointerId !== undefined && event.pointerId !== drag.pointerId)) return null;
  const dx = event.clientX - drag.startX;
  const dy = event.clientY - drag.startY;
  if (Math.abs(dx) + Math.abs(dy) > 5) drag.moved = true;
  if (!drag.moved) return null;
  const position = clampDockPosition(drag.left + dx, drag.top + dy, panel.width, panel.height, viewportWidth, viewportHeight);
  return { ...position, side: position.left + panel.width / 2 < viewportWidth / 2 ? 'left' : 'right' };
}

export function endDockDrag(drag, event, panel, viewportWidth, viewportHeight) {
  if (!drag || (drag.pointerId !== undefined && event.pointerId !== drag.pointerId)) return { matched: false };
  if (event.canceled) return { matched: true, canceled: true };
  const dx = event.clientX - drag.startX;
  if (Math.abs(dx) > 85) return { matched: true, hidden: true, side: dx < 0 ? 'left' : 'right' };
  if (drag.moved && panel) {
    const side = panel.left + panel.width / 2 < viewportWidth / 2 ? 'left' : 'right';
    return { matched: true, left: side === 'left' ? 8 : Math.max(8, viewportWidth - panel.width - 8), top: Math.max(8, Math.min(viewportHeight - panel.height - 8, panel.top)), side, hidden: false };
  }
  if (drag.hiddenAtStart) return { matched: true, hidden: false };
  return { matched: true };
}
