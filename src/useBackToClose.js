import { useEffect } from 'react';

const MARK = 'pwOverlay';

/** While `open`, the browser's Back button or swipe closes the overlay instead of leaving the app. */
export function useBackToClose(open, close) {
  useEffect(() => {
    if (!open) return;
    if (!window.history.state?.[MARK]) window.history.pushState({ ...window.history.state, [MARK]: true }, '');
    const onPop = () => close();
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      // Closed from inside the app: drop the entry we added so Back is not needed twice.
      if (window.history.state?.[MARK]) window.history.back();
    };
  }, [open]);
}
