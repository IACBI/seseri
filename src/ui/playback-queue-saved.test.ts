// @vitest-environment jsdom
/**
 * Queued episodes that are only on the device: their show has dropped them, or
 * cannot be read. One controller for the file, because each one answers the
 * engine's events for as long as the page lives.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const saved = vi.hoisted(() => [] as unknown[]);
const resume = vi.hoisted(() => ({ ask: (): void => undefined }));
vi.mock('../storage/db', async (original) => ({
  ...(await original<typeof import('../storage/db')>()),
  getCachedFeed: async () => undefined,
  putCachedFeed: async () => undefined,
  putResume: async () => undefined,
  getResume: async () => resume.ask(),
  getDownload: async () => undefined,
  listDownloads: async () => saved,
}));
vi.mock('./toast', () => ({ toast: vi.fn() }));

import { audio } from '../player/engine';
import { playing } from '../player/session';
import { clearQueue, enqueue, queue } from '../state/queue';
import { DEFAULT_SETTINGS, settings } from '../state/settings';
import { createPlaybackController } from './playback-controller';

const A = 'https://feeds.example.com/a';
const B = 'https://feeds.example.com/b';
const ITEM = { feedId: 'rss:' + B, trackId: 'b9', title: 'b9', feedName: 'B' };

const episode = (id: string) => ({
  trackId: id,
  trackName: id,
  releaseDate: 'Mon, 01 Jan 2024 00:00:00 GMT',
  episodeUrl: `https://cdn.example.com/${id}.mp3`,
  trackTimeMillis: 0,
});
const feedXml = (id: string): string =>
  `<?xml version="1.0"?><rss version="2.0"><channel><title>S</title><item><title>${id}</title>
   <guid>${id}</guid><enclosure url="https://cdn.example.com/${id}.mp3" type="audio/mpeg"/></item></channel></rss>`;

const bodies = new Map<string, string>();
const ctl = createPlaybackController();

beforeEach(async () => {
  clearQueue();
  saved.length = 0;
  saved.push({ id: 'b9', feedId: 'rss:' + B, title: 'b9', bytes: 1, addedAt: 1, episode: episode('b9') });
  bodies.clear();
  bodies.set(A, feedXml('a1'));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      const hit = [...bodies].find(([feed]) => String(url).includes(encodeURIComponent(feed)));
      return new Response(hit?.[1] ?? '', { status: hit ? 200 : 404 });
    }),
  );
  settings.set({ ...DEFAULT_SETTINGS, allowPublicProxies: true });
  ctl.openFeed({ kind: 'rss', url: A });
  await vi.waitFor(() => expect(ctl.session().filtered).toHaveLength(1));
  ctl.playEpisode(0, false);
  await vi.waitFor(() => expect(audio.src).toContain('a1.mp3'));
});

afterEach(() => {
  resume.ask = () => undefined;
  ctl.reset();
});

it('plays one its show has dropped', async () => {
  bodies.set(B, feedXml('b1'));
  enqueue(ITEM);
  audio.dispatchEvent(new Event('ended'));
  await vi.waitFor(() => expect(playing()?.trackId).toBe('b9'));
  expect(queue()).toEqual([]);
});

it('plays one whose show cannot be reached', async () => {
  enqueue(ITEM);
  audio.dispatchEvent(new Event('ended'));
  await vi.waitFor(() => expect(playing()?.trackId).toBe('b9'));
});

it('does not start one that was taken off the queue while it was looked up', async () => {
  const asked = vi.fn(() => clearQueue());
  resume.ask = asked;
  enqueue(ITEM);
  audio.dispatchEvent(new Event('ended'));
  await vi.waitFor(() => expect(asked).toHaveBeenCalled());
  await new Promise((r) => setTimeout(r, 30));
  expect(playing()?.trackId).toBe('a1');
});
