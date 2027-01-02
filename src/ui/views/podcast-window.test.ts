// @vitest-environment jsdom
/**
 * How much of a long archive is in the page.
 *
 * The list renders a window and grows it to reach the playing row. Re-ordering
 * the list has to move that row in the same step: a list paired with the row's
 * old place grows the window to a position nothing is playing at.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { downloadJobs, type DownloadJob } from '../../player/download-jobs';
import { playing } from '../../player/session';
import { t } from '../../i18n';
import { DEFAULT_SETTINGS, settings } from '../../state/settings';
import { createPlaybackController, type PlaybackController } from '../playback-controller';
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
  downloadJobs.set(new Map());
  vi.unstubAllGlobals();
});

const rows = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('.ep-item')];
const more = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('.ep-more')];

async function openLong(): Promise<PlaybackController> {
  document.body.innerHTML = '<div id="app"></div>';
  renderShell(document.getElementById('app') as HTMLElement);
  const playback = createPlaybackController();
  initPodcastView({ playback, onBack: () => undefined, openNowPlaying: () => undefined });
  showView('podcast', { focus: false });
  playback.openFeed({ kind: 'rss', url: FEED });
  await waitFor(() => playback.session().filtered.length === COUNT);
  return playback;
}

describe('growing the window', () => {
  it('adds rows after the ones already there', async () => {
    const playback = await openLong();
    const first = rows();
    expect(first).toHaveLength(200);

    more()[0]?.click();
    const grown = rows();
    expect(grown).toHaveLength(400);
    expect(first.every((row, i) => grown[i] === row)).toBe(true);
    expect(grown.map((row) => row.dataset.key)).toEqual(
      playback
        .session()
        .filtered.slice(0, 400)
        .map((ep) => String(ep.trackId)),
    );
    // One button, last, and it says how many are left.
    expect(more()).toHaveLength(1);
    expect(more()[0]?.textContent).toBe(t('ep_show_more', 50));
    expect(document.getElementById('epList')?.lastElementChild).toBe(more()[0]);

    more()[0]?.click();
    expect(rows()).toHaveLength(COUNT);
    expect(more()).toHaveLength(0);
  }, 30_000);

  it('leaves the keyboard on the first new row, or on the row it was on', async () => {
    await openLong();
    more()[0]?.focus();
    more()[0]?.click();
    expect(document.activeElement).toBe(rows()[200]?.querySelector('.ep-open'));
    expect(document.querySelectorAll('.ep-open[tabindex="0"]')).toHaveLength(1);

    const button = rows()[3]?.querySelector<HTMLElement>('.ep-q-btn');
    button?.focus();
    more()[0]?.click();
    expect(rows()).toHaveLength(COUNT);
    expect(document.activeElement).toBe(button);
  }, 30_000);

  it('still updates the rows it keeps', async () => {
    const playback = await openLong();
    const id = String(playback.session().filtered[1]?.trackId);
    // The playing row is past the window, so one update both grows the list and
    // changes what is in it.
    playback.playEpisode(1, false);
    playback.playEpisode(250, false);
    expect(rows()).toHaveLength(400);
    expect(rows()[1]?.classList.contains('active')).toBe(false);
    expect(rows()[250]?.classList.contains('active')).toBe(true);

    const run = (received: number): void => {
      const job = {
        id,
        feedId: 'rss:' + FEED,
        received,
        total: 100,
        ephemeral: false,
      } as unknown as DownloadJob;
      downloadJobs.set(new Map([[id, job]]));
    };
    run(10);
    const bar = rows()[1]?.querySelector('[role="progressbar"]');
    expect(bar?.getAttribute('aria-valuenow')).toBe('10');
    more()[0]?.click();
    run(55);
    expect(rows()[1]?.querySelector('[role="progressbar"]')).toBe(bar);
    expect(bar?.getAttribute('aria-valuenow')).toBe('55');
  }, 30_000);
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
