// @vitest-environment jsdom
/**
 * Seek bars over audio that has no length: a live stream reports `Infinity`,
 * which is truthy, and a fraction of it is not a position the element accepts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPlaybackController } from './playback-controller';
import { initMiniPlayer } from './mini-player';
import { renderShell } from './shell';
import { initWaveform } from './waveform';
import { audio } from '../player/engine';

let duration: number;
let seeks: number[];

beforeEach(() => {
  seeks = [];
  Object.defineProperty(audio, 'duration', { configurable: true, get: () => duration });
  Object.defineProperty(audio, 'currentTime', {
    configurable: true,
    get: () => 0,
    set: (v: number) => {
      seeks.push(v);
    },
  });
});

afterEach(() => {
  for (const prop of ['duration', 'currentTime']) {
    delete (audio as unknown as Record<string, unknown>)[prop];
  }
});

function tapMiddle(bar: HTMLElement): void {
  bar.getBoundingClientRect = () => ({ left: 0, width: 200 }) as DOMRect;
  bar.dispatchEvent(new MouseEvent('pointerdown', { clientX: 100 }));
}

function waveform(): HTMLElement {
  const el = (): HTMLElement => document.createElement('div');
  const wrap = el();
  initWaveform(
    { wrap, base: el(), fill: el(), head: el(), tip: el() },
    { seekRel: vi.fn(), skipBack: () => 10, skipFwd: () => 30 },
  );
  return wrap;
}

function dock(): HTMLElement {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      disconnect(): void {}
    },
  );
  document.body.innerHTML = '<div id="app"></div>';
  renderShell(document.getElementById('app') as HTMLElement);
  initMiniPlayer({ playback: createPlaybackController(), onOpen: () => undefined });
  return document.getElementById('miniScrub') as HTMLElement;
}

describe.each([
  ['Now Playing', waveform],
  ['the mini dock', dock],
])('the seek bar in %s', (_name, build) => {
  it('seeks to where it was tapped', () => {
    duration = 600;
    tapMiddle(build());
    expect(seeks).toEqual([300]);
  });

  it('leaves the other mouse buttons to the browser', () => {
    duration = 600;
    const bar = build();
    bar.getBoundingClientRect = () => ({ left: 0, width: 200 }) as DOMRect;
    bar.dispatchEvent(new MouseEvent('pointerdown', { clientX: 100, button: 2 }));
    expect(seeks).toEqual([]);
  });

  it('goes to either end from the keyboard', () => {
    duration = 600;
    const bar = build();
    bar.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home' }));
    bar.dispatchEvent(new KeyboardEvent('keydown', { key: 'End' }));
    expect(seeks[0]).toBe(0);
    expect(seeks[1]).toBeGreaterThan(590);
  });

  it('ignores a tap while there is no length to measure against', () => {
    duration = Infinity;
    tapMiddle(build());
    expect(seeks).toEqual([]);
  });
});

it('does not seek a live stream to its end from the keyboard', () => {
  duration = Infinity;
  waveform().dispatchEvent(new KeyboardEvent('keydown', { key: 'End' }));
  expect(seeks).toEqual([]);
});
