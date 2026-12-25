// @vitest-environment jsdom
/**
 * A private feed's address is the subscriber's key, and both share buttons put
 * that address in the link. Neither may send it before the listener has agreed.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const ask = vi.hoisted(() => ({ settle: null as ((ok: boolean) => void) | null }));
const confirmDialog = vi.hoisted(() =>
  vi.fn((_key: string) => new Promise<boolean>((resolve) => (ask.settle = resolve))),
);
vi.mock('../confirm', () => ({ confirmDialog }));

import type { Episode } from '../../feeds/types';
import { playing } from '../../player/session';
import { signal } from '../../state/signals';
import {
  emptySession,
  type PlaybackController,
  type PlaybackSession,
} from '../playback-controller';
import { renderShell } from '../shell';
import { initNowPlaying } from './now-playing';
import { initPodcastView } from './podcast';

const PRIVATE = 'rss:https://www.patreon.com/rss/show?auth=TEST-SUBSCRIBER-KEY';
const PUBLIC = 'rss:https://feeds.example.com/show';

const session = signal<PlaybackSession>(emptySession());
const episode: Episode = {
  trackId: 'e1',
  trackName: 'Episode',
  releaseDate: '',
  episodeUrl: 'https://cdn.example.com/1.mp3',
  trackTimeMillis: 60_000,
};
const shared = vi.fn((_data: ShareData) => Promise.resolve());

function open(id: string): void {
  const meta = { id, name: 'Show', artist: '', art: '' };
  session.set({ ...emptySession(), meta });
  playing.set({ feedId: id, meta, episodes: [episode], index: 0, trackId: 'e1' });
}

const answer = async (ok: boolean): Promise<void> => {
  ask.settle?.(ok);
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

beforeAll(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
  );
  Element.prototype.scrollIntoView = () => undefined;
  const app = document.createElement('div');
  document.body.append(app);
  renderShell(app);
  const playback = { session } as unknown as PlaybackController;
  initPodcastView({ playback, onBack: () => undefined, openNowPlaying: () => undefined });
  initNowPlaying({ playback, openQueue: () => undefined });
});

beforeEach(() => {
  shared.mockClear();
  confirmDialog.mockClear();
  Object.defineProperty(navigator, 'share', { configurable: true, value: shared });
});

afterEach(() => {
  playing.set(null);
});

describe.each(['shareBtn', 'npShare'])('#%s', (id) => {
  const press = (): void => document.getElementById(id)?.click();

  it('shares a public feed straight away', () => {
    open(PUBLIC);
    press();
    expect(confirmDialog).not.toHaveBeenCalled();
    expect(shared).toHaveBeenCalledTimes(1);
  });

  it('sends nothing for a private feed until the listener agrees', async () => {
    open(PRIVATE);
    press();
    expect(confirmDialog).toHaveBeenCalledWith('confirm_share_private');
    expect(shared).not.toHaveBeenCalled();

    await answer(true);
    expect(shared).toHaveBeenCalledTimes(1);
    expect(String(shared.mock.calls[0]?.[0].url)).toContain('TEST-SUBSCRIBER-KEY');
  });

  it('sends nothing at all when they decline', async () => {
    open(PRIVATE);
    press();
    await answer(false);
    expect(shared).not.toHaveBeenCalled();
  });
});
