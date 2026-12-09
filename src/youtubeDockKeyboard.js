export function isTypingTarget(target) {
  return Boolean(target?.closest?.('input, textarea, select, [contenteditable="true"], [role="textbox"]'));
}

export function getYoutubeDockKeyboardState(state, key, viewport, panel) {
  if (key === 'h' || key === 'H') {
    return { ...state, hidden: true };
  }

  const width = panel.width || 252;
  const height = panel.height || 170;
  const left = key === 'ArrowLeft' ? 8
    : key === 'ArrowRight' ? Math.max(8, viewport.width - width - 8)
      : state.left ?? Math.max(8, viewport.width - width - 8);
  const maxTop = Math.max(8, viewport.height - height - 8);
  const top = key === 'ArrowUp' ? Math.max(8, (state.top ?? 8) - 40)
    : key === 'ArrowDown' ? Math.min(maxTop, Math.max(8, (state.top ?? 8) + 40))
      : state.top;

  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key)) return null;
  return { ...state, left, top, side: key === 'ArrowLeft' ? 'left' : key === 'ArrowRight' ? 'right' : state.side, hidden: false };
}
