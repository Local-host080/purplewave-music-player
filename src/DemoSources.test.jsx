import React from 'react';
import { render, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DemoSources, { makeToneUrl } from './DemoSources.jsx';

afterEach(() => { cleanup(); localStorage.clear(); });

function fakeAudio() {
  const listeners = {};
  const audio = {
    paused: true,
    addEventListener: (type, fn) => { listeners[type] = fn; },
    play: vi.fn(async () => { audio.paused = false; listeners.playing(); }),
    pause: vi.fn(() => { audio.paused = true; }),
  };
  return audio;
}

function open(props = {}) {
  const audio = fakeAudio();
  const playYouTube = vi.fn(async () => {});
  const pauseYouTube = vi.fn();
  const all = { track: { id: 'dQw4w9WgXcQ', title: 'Song', artist: 'Artist' }, playing: false, personal: true, pauseYouTube, playYouTube, createAudio: () => audio, ...props };
  const view = render(<DemoSources {...all} />);
  const click = name => fireEvent.click(view.getByRole(name === 'Play current song' ? 'button' : 'switch', { name }));
  const status = text => waitFor(() => expect(view.getByRole('status').textContent).toBe(text));
  return { view, all, audio, playYouTube, pauseYouTube, click, status };
}

describe('demo sources panel', () => {
  it('plays the demo source first, with YouTube paused', async () => {
    const app = open();
    app.click('Play current song');
    await app.status('Playing from the demo source.');
    expect(app.pauseYouTube).toHaveBeenCalled();
    expect(app.playYouTube).not.toHaveBeenCalled();
  });

  it('falls back to YouTube when the demo source is broken', async () => {
    const app = open();
    app.click('Break the demo source');
    app.click('Play current song');
    await app.status('Playing from YouTube.');
    expect(app.audio.play).not.toHaveBeenCalled();
  });

  it('switching off stops the tone, is remembered, and leaves only YouTube', async () => {
    const app = open();
    app.click('Play current song');
    await app.status('Playing from the demo source.');
    app.click('Extra sources');
    expect(app.audio.paused).toBe(true);
    expect(localStorage.getItem('pw-external-providers')).toBe('off');
    app.click('Play current song');
    await app.status('Playing from YouTube.');
    expect(app.audio.play).toHaveBeenCalledTimes(1);
  });

  it('stops the tone when YouTube starts or the panel closes', async () => {
    const app = open();
    app.click('Play current song');
    await app.status('Playing from the demo source.');
    app.view.rerender(<DemoSources {...app.all} playing />);
    expect(app.audio.paused).toBe(true);
    app.view.rerender(<DemoSources {...app.all} />);
    app.click('Play current song');
    await app.status('Playing from the demo source.');
    app.view.unmount();
    expect(app.audio.paused).toBe(true);
  });

  it('cannot run in Together mode', () => {
    const app = open({ personal: false });
    expect(app.view.getByRole('button', { name: 'Play current song' }).disabled).toBe(true);
  });

  it('makes a well-formed tone', () => {
    const bytes = atob(makeToneUrl(1, 8000).split(',')[1]);
    expect(bytes.slice(0, 4)).toBe('RIFF');
    expect(bytes.length).toBe(44 + 8000);
  });
});
