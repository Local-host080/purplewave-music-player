export function isTypingTarget(target) {
  return Boolean(target?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]'));
}

export function getYoutubeDockKeyboardState(state, key, viewport, panel, shiftKey = false) {
  if (key === 'h' || key === 'H') {
    return { ...state, hidden: true };
  }

  const width = panel.width || 252;
  const height = panel.height || 170;
  const currentLeft = state.left ?? Math.max(8, viewport.width - width - 8);
  const maxLeft = Math.max(8, viewport.width - width - 8);
  const left = key === 'ArrowLeft' ? (shiftKey ? 8 : Math.max(8, currentLeft - 40))
    : key === 'ArrowRight' ? (shiftKey ? maxLeft : Math.min(maxLeft, currentLeft + 40))
      : currentLeft;
  const maxTop = Math.max(8, viewport.height - height - 8);
  const top = key === 'ArrowUp' ? Math.max(8, (state.top ?? 8) - 40)
    : key === 'ArrowDown' ? Math.min(maxTop, Math.max(8, (state.top ?? 8) + 40))
      : state.top;

  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key)) return null;
  const side = key === 'ArrowLeft' && shiftKey ? 'left'
    : key === 'ArrowRight' && shiftKey ? 'right'
      : state.side;
  return { ...state, left, top, side, hidden: false };
}
