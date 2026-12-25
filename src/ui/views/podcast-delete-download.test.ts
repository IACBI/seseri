// @vitest-environment jsdom
/**
 * Deleting a download asks first, and the list can change while it asks. The
 * answer was applied to the row number, which by then could be another episode.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DownloadRecord } from '../../storage/db';

const FEED = 'https://feeds.example.com/del';
const records = vi.hoisted(() => new Map<string, DownloadRecord>());
vi.mock('../../storage/db', async (original) => ({
  ...(await original<typeof import('../../storage/db')>()),
  getCachedFeed: async () => undefined,
  putCachedFeed: async () => undefined,
  putResume: async () => undefined,
  getDownload: async (id: string) => records.get(id),
  listDownloads: async () => [...records.values()],
  deleteDownload: async (id: string) => void records.delete(id),
}));
const answer = vi.hoisted(() => ({ give: (_ok: boolean): void => undefined }));
vi.mock('../confirm', () => ({
  confirmDialog: () => new Promise<boolean>((resolve) => (answer.give = resolve)),
}));
const started = vi.hoisted(() => vi.fn(async () => 'aborted'));
vi.mock('../../player/download-jobs', async (original) => ({
  ...(await original<typeof import('../../player/download-jobs')>()),
  startDownload: started,
}));

import { DEFAULT_SETTINGS, settings } from '../../state/settings';
import { createPlaybackController, type PlaybackController } from '../playback-controller';
import { renderShell } from '../shell';
import { initPodcastView } from './podcast';

const item = (n: number): string => `<item><title>Ep ${n}</title><guid>d${n}</guid>
  <pubDate>Mon, 0${n} Jan 2024 00:00:00 GMT</pubDate>
  <enclosure url="https://cdn.example.com/d${n}.mp3" type="audio/mpeg"/></item>`;
const XML = `<?xml version="1.0"?><rss version="2.0"><channel><title>Del</title>
  ${item(1)}${item(2)}${item(3)}</channel></rss>`;

let playback: PlaybackController;

async function waitFor(pred: () => boolean): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (pred()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('timed out');
}
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 30));

beforeEach(async () => {
  localStorage.clear();
  started.mockClear();
  records.clear();
  for (const id of ['d1', 'd3']) {
    records.set(id, { id, feedId: 'rss:' + FEED, title: id, bytes: 1, addedAt: 1 });
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(XML, { status: 200 })),
  );
  vi.stubGlobal('caches', { open: async () => ({ delete: async () => true }) });
  Element.prototype.scrollIntoView = () => undefined;
  settings.set({ ...DEFAULT_SETTINGS, allowPublicProxies: true, defaultSort: 'asc' });
  document.body.innerHTML = '<div id="app"></div>';
  renderShell(document.getElementById('app') as HTMLElement);
  playback = createPlaybackController();
  initPodcastView({ playback, onBack: () => undefined, openNowPlaying: () => undefined });
  playback.openFeed({ kind: 'rss', url: FEED });
  await waitFor(() => document.querySelectorAll('.ep-dl-btn.done').length === 2);
});

afterEach(() => vi.unstubAllGlobals());

const askToDeleteFirst = (): void =>
  document.querySelector<HTMLButtonElement>('.ep-item .ep-dl-btn.done')?.click();

describe('confirming that a download may be deleted', () => {
  it('deletes the episode that was asked about, wherever it is by then', async () => {
    askToDeleteFirst(); // d1
    playback.toggleSort(); // d3 is on that row now
    answer.give(true);
    await settle();

    expect([...records.keys()]).toEqual(['d3']);
  });

  it('does not download an episode whose copy went away while it asked', async () => {
    askToDeleteFirst();
    records.delete('d1');
    const left = new Set(playback.session().downloadedIds);
    left.delete('d1');
    playback.session.update((s) => ({ ...s, downloadedIds: left }));
    answer.give(true);
    await settle();

    expect(started).not.toHaveBeenCalled();
    expect([...records.keys()]).toEqual(['d3']);
  });
});
