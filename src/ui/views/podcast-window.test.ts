// @vitest-environment jsdom
/**
 * How much of a long archive is in the page.
 *
 * The list renders a window and grows it to reach the playing row. Re-ordering
 * the list has to move that row in the same step: a list paired with the row's
 * old place grows the window to a position nothing is playing at.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { playing } from '../../player/session';
import { DEFAULT_SETTINGS, settings } from '../../state/settings';
import { createPlaybackController } from '../playback-controller';
import { renderShell } from '../shell';
import { showView } from '../views';
import { initPodcastView } from './podcast';

const FEED = 'https://feeds.example.com/window';
const COUNT = 450;
const XML = `<?xml version="1.0"?><rss version="2.0"><channel><title>Long</title>${Array.from(
  { length: COUNT },
  (_, i) => `<item><title>Episode ${i}</title><guid>w${i}</guid>
    <pubDate>${new Date(Date.UTC(2020, 0, 1 + i)).toUTCString()}</pubDate>
    <enclosure url="https://cdn.example.com/w${i}.mp3" type="audio/mpeg"/></item>`,
).join('')}</channel></rss>`;

async function waitFor(pred: () => boolean): Promise<void> {
  for (let i = 0; i < 1000; i++) {
    if (pred()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('timed out');
}

beforeEach(() => {
  Element.prototype.scrollIntoView = () => undefined;
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(XML, { status: 200 })),
  );
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe(): void {}
      disconnect(): void {}
    },
  );
  settings.set({ ...DEFAULT_SETTINGS, allowPublicProxies: true, defaultSort: 'asc' });
});

afterEach(() => {
  playing.set(null);
  vi.unstubAllGlobals();
});

it('stays one batch long when a list with a late row playing is re-ordered', async () => {
  document.body.innerHTML = '<div id="app"></div>';
  renderShell(document.getElementById('app') as HTMLElement);
  const playback = createPlaybackController();
  initPodcastView({ playback, onBack: () => undefined, openNowPlaying: () => undefined });
  showView('podcast', { focus: false });
  playback.openFeed({ kind: 'rss', url: FEED });
  await waitFor(() => playback.session().filtered.length === COUNT);
  const rows = (): number => document.querySelectorAll('.ep-item').length;
  playback.playEpisode(COUNT - 10, false);
  expect(rows()).toBe(COUNT);

  playback.toggleSort();
  expect(playback.session().currentIndex).toBe(9);
  expect(rows()).toBe(200);

  playback.toggleSort();
  playback.setFilter('Episode 44');
  expect(playback.session().currentIndex).toBe(1);
  expect(rows()).toBe(11);
}, 30_000);
