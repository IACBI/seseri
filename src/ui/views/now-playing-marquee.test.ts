// @vitest-environment jsdom
/**
 * The feed name on the Now Playing sheet drifts when it is too long.
 *
 * A closed sheet is hidden, not removed, so its name kept its width and went on
 * drifting for as long as anything was playing, behind whatever was on screen.
 */
import { beforeEach, expect, it, vi } from 'vitest';
import { playing, type PlayingSession } from '../../player/session';
import type { PlaybackController } from '../playback-controller';
import { renderShell } from '../shell';
import { initNowPlaying } from './now-playing';

const SESSION: PlayingSession = {
  feedId: 'rss:https://feeds.example.com/m',
  meta: { id: 'rss:https://feeds.example.com/m', name: 'A long show name', artist: '', art: '' },
  episodes: [
    {
      trackId: 'a',
      trackName: 'Episode a',
      releaseDate: '',
      episodeUrl: 'https://cdn.example.com/a.mp3',
      trackTimeMillis: 60_000,
    },
  ],
  index: 0,
  trackId: 'a',
};

const frame = (): Promise<void> => new Promise((r) => setTimeout(r, 60));

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
  );
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  Element.prototype.scrollIntoView = () => undefined;
});

it('drifts the feed name only while the sheet is open', async () => {
  let drifting = 0;
  Element.prototype.animate = function (this: Element): Animation {
    if (!this.closest('#npFeed')) return { cancel() {}, pause() {} } as unknown as Animation;
    drifting = 1;
    const still = (): void => void (drifting = 0);
    return { cancel: still, pause: still } as unknown as Animation;
  };
  const app = document.createElement('div');
  document.body.append(app);
  renderShell(app);
  const sheet = initNowPlaying({
    playback: {} as PlaybackController,
    openQueue: () => undefined,
  });
  const name = document.getElementById('npFeed') as HTMLElement;
  Object.defineProperty(name, 'clientWidth', { get: () => 100 });
  Object.defineProperty(name, 'scrollWidth', { get: () => 400 });

  playing.set(SESSION);
  await frame();
  expect(name.textContent).toBe('A long show name');
  expect(drifting).toBe(0);

  sheet.open();
  await frame();
  expect(drifting).toBe(1);

  sheet.close();
  await frame();
  expect(drifting).toBe(0);
});
