// @vitest-environment jsdom
/**
 * Downloads belong to the feed they came from.
 *
 * An RSS episode id is whatever the publisher wrote in `<guid>`. A feed that
 * copied another show's guid therefore had its audio played, and badged as
 * downloaded, under that other show.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DownloadRecord } from '../storage/db';

const FEED = 'https://feeds.example.com/scope';
const records = vi.hoisted(() => new Map<string, DownloadRecord>());
vi.mock('../storage/db', async (original) => ({
  ...(await original<typeof import('../storage/db')>()),
  getCachedFeed: async () => undefined,
  putCachedFeed: async () => undefined,
  putResume: async () => undefined,
  getDownload: async (id: string) => records.get(id),
  listDownloads: async () => [...records.values()],
  deleteDownload: async (id: string) => void records.delete(id),
}));

import { audio } from '../player/engine';
import { playing } from '../player/session';
import { removeDownload } from '../player/offline';
import { DEFAULT_SETTINGS, settings } from '../state/settings';
import { loadPlayed } from '../storage/played';
import { createPlaybackController } from './playback-controller';

const record = (id: string, feedId: string): DownloadRecord => ({
  id,
  feedId,
  title: id,
  bytes: 1,
  addedAt: 1,
});

const item = (id: string, day: number): string =>
  `<item><title>${id}</title><guid>${id}</guid>
   <pubDate>Mon, 0${day} Jan 2024 00:00:00 GMT</pubDate>
   <enclosure url="https://cdn.example.com/${id}.mp3" type="audio/mpeg"/></item>`;
const XML = `<?xml version="1.0"?><rss version="2.0"><channel><title>S</title>${item('copied', 1)}${item('own', 2)}</channel></rss>`;

async function waitFor(pred: () => boolean, label: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (pred()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('timed out waiting for: ' + label);
}

beforeEach(() => {
  localStorage.clear();
  loadPlayed();
  playing.set(null);
  records.clear();
  records.set('copied', record('copied', 'rss:https://other.example/feed'));
  records.set('own', record('own', 'rss:' + FEED));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) =>
      String(url).includes(encodeURIComponent(FEED))
        ? new Response(XML, { status: 200 })
        : new Response('', { status: 404 }),
    ),
  );
  vi.stubGlobal('caches', {
    open: async () => ({
      match: async () => ({ blob: async () => ({}) }),
      delete: async () => true,
    }),
  });
  URL.createObjectURL = vi.fn(() => 'blob:saved-copy');
  URL.revokeObjectURL = vi.fn();
  settings.set({ ...DEFAULT_SETTINGS, allowPublicProxies: true, defaultSort: 'asc' });
  vi.spyOn(audio, 'load').mockImplementation(() => undefined);
  vi.spyOn(audio, 'play').mockImplementation(() => Promise.resolve());
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  settings.set({ ...DEFAULT_SETTINGS });
});

async function open(): Promise<ReturnType<typeof createPlaybackController>> {
  const ctl = createPlaybackController();
  ctl.openFeed({ kind: 'rss', url: FEED });
  await waitFor(() => ctl.session().filtered.length === 2, 'the feed to list');
  await waitFor(() => ctl.session().downloadedIds.has('own'), 'the downloads to be read');
  return ctl;
}

describe('a download saved from another feed under the same id', () => {
  it('does not mark the row as downloaded', async () => {
    const ctl = await open();
    expect([...ctl.session().downloadedIds]).toEqual(['own']);
  });

  it('is not what plays', async () => {
    const ctl = await open();
    ctl.playEpisode(0, false);
    await waitFor(() => !!audio.src, 'a source');
    expect(audio.src).toBe('https://cdn.example.com/copied.mp3');

    ctl.playEpisode(1, false);
    await waitFor(() => audio.src.startsWith('blob:'), 'the saved copy');
  });

  it('is not deleted when this feed is marked played', async () => {
    const ctl = await open();
    settings.set({ ...settings(), deleteAfterPlayed: true });
    ctl.togglePlayed(0);
    ctl.togglePlayed(1);
    await waitFor(() => !records.has('own'), 'the played copy to be deleted');
    expect(records.has('copied')).toBe(true);
  });
});

describe('the list on screen', () => {
  it('follows a copy deleted somewhere else', async () => {
    const ctl = await open();
    ctl.setFilterMode('downloaded');
    expect(ctl.session().filtered.map((e) => e.trackId)).toEqual(['own']);

    await removeDownload('own', 'rss:' + FEED);
    await waitFor(() => ctl.session().downloadedIds.size === 0, 'the list to notice');
    expect(ctl.session().filtered).toEqual([]);
  });

  it('still offers a saved episode the publisher has taken down', async () => {
    const episode = {
      trackId: 'pulled',
      trackName: 'Pulled',
      releaseDate: '2024-01-03T00:00:00Z',
      episodeUrl: 'https://cdn.example.com/pulled.mp3',
      trackTimeMillis: 0,
    };
    records.set('pulled', { ...record('pulled', 'rss:' + FEED), episode });
    const ctl = createPlaybackController();
    ctl.openFeed({ kind: 'rss', url: FEED });
    await waitFor(() => ctl.session().filtered.length === 3, 'the saved episode to be listed');

    ctl.playEpisode(2, false);
    await waitFor(() => audio.src.startsWith('blob:'), 'the saved copy');
    expect(playing()?.trackId).toBe('pulled');
  });
});
