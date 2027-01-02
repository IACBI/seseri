// @vitest-environment jsdom
/** Two shows that both number their episodes from 1. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const lookup = vi.hoisted(() => ({ wait: Promise.resolve() as Promise<unknown> }));
vi.mock('../storage/db', async (original) => ({
  ...(await original<typeof import('../storage/db')>()),
  getCachedFeed: async () => undefined,
  putCachedFeed: async () => undefined,
  putResume: async () => undefined,
  getResume: async () => undefined,
  getDownload: async () => {
    await lookup.wait;
    return undefined;
  },
  listDownloads: async () => [],
}));
vi.mock('./toast', () => ({ toast: vi.fn() }));

import { audio } from '../player/engine';
import { playing } from '../player/session';
import { DEFAULT_SETTINGS, settings } from '../state/settings';
import { historyKey } from '../storage/history-key';
import { clearPlayed, isPlayed, savedPosition } from '../storage/played';
import { clearProgress } from '../storage/progress';
import { createPlaybackController } from './playback-controller';

const A = 'https://feeds.example.com/a';
const B = 'https://feeds.example.com/b';
const keyIn = (feed: string): string => historyKey('1', 'rss:' + feed);
const xml = (host: string): string =>
  `<?xml version="1.0"?><rss version="2.0"><channel><title>S</title><item><title>One</title><guid>1</guid>
   <enclosure url="https://${host}.example.com/1.mp3" type="audio/mpeg"/></item></channel></rss>`;

const ctl = createPlaybackController();

async function play(feed: string, host: string): Promise<void> {
  ctl.openFeed({ kind: 'rss', url: feed });
  await vi.waitFor(() => expect(ctl.session().filtered[0]?.episodeUrl).toContain(host));
  ctl.playEpisode(0, false);
  await vi.waitFor(() => expect(audio.src).toContain(host));
}

function at(seconds: number): void {
  audio.currentTime = seconds;
  audio.dispatchEvent(new Event('timeupdate'));
  audio.dispatchEvent(new Event('pause'));
}

beforeEach(() => {
  clearProgress();
  clearPlayed();
  lookup.wait = Promise.resolve();
  settings.set({ ...DEFAULT_SETTINGS, allowPublicProxies: true });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) =>
      String(url).includes(encodeURIComponent(A)) ? new Response(xml('a')) : new Response(xml('b')),
    ),
  );
});

afterEach(() => ctl.reset());

it('each keeps its own place', async () => {
  await play(A, 'a');
  at(320);
  await play(B, 'b');
  expect(savedPosition(keyIn(A))).toBe(320);
  expect(savedPosition(keyIn(B))).toBe(0);
  at(40);
  expect(savedPosition(keyIn(A))).toBe(320);
  expect(savedPosition(keyIn(B))).toBe(40);
});

it('marking one heard says nothing about the other', async () => {
  ctl.openFeed({ kind: 'rss', url: A });
  await vi.waitFor(() => expect(ctl.session().filtered).toHaveLength(1));
  ctl.togglePlayed(0);
  expect(isPlayed(keyIn(A))).toBe(true);
  expect(isPlayed(keyIn(B))).toBe(false);

  ctl.openFeed({ kind: 'rss', url: B });
  await vi.waitFor(() => expect(ctl.session().filtered[0]?.episodeUrl).toContain('//b.'));
  ctl.setFilterMode('unplayed');
  expect(ctl.session().filtered).toHaveLength(1);
});

it('the one still sounding while the other is looked up does not write to it', async () => {
  await play(A, 'a');
  at(320);
  ctl.openFeed({ kind: 'rss', url: B });
  await vi.waitFor(() => expect(ctl.session().filtered[0]?.episodeUrl).toContain('//b.'));
  let found = (): void => undefined;
  lookup.wait = new Promise<void>((done) => (found = done));
  ctl.playEpisode(0, false);
  expect(playing()?.feedId).toBe('rss:' + B);
  expect(audio.src).toContain('//a.');
  at(330);
  expect(savedPosition(keyIn(B))).toBe(0);
  found();
  await vi.waitFor(() => expect(audio.src).toContain('//b.'));
});
