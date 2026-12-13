import React, { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useBackToClose } from './useBackToClose.js';

function Harness() {
  const [open, setOpen] = useState(false);
  useBackToClose(open, () => setOpen(false));
  return <><button onClick={() => setOpen(value => !value)}>toggle</button>{open && <p>Now Playing</p>}</>;
}

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('useBackToClose', () => {
  it('closes the overlay on Back without leaving the page', async () => {
    render(<Harness />);
    const before = window.location.href;
    fireEvent.click(screen.getByText('toggle'));
    expect(window.history.state).toMatchObject({ pwOverlay: true });
    window.history.back();
    await waitFor(() => expect(screen.queryByText('Now Playing')).toBeNull());
    expect(window.location.href).toBe(before);
  });

  it('removes its history entry when the overlay is closed from the app', async () => {
    render(<Harness />);
    const back = vi.spyOn(window.history, 'back');
    fireEvent.click(screen.getByText('toggle'));
    fireEvent.click(screen.getByText('toggle'));
    expect(back).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(window.history.state?.pwOverlay).toBeFalsy());
  });
});
