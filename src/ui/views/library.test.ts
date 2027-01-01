// @vitest-environment jsdom
/**
 * Library: deleting asks first, everything listed can be opened, and the
 * keyboard stays in the list when a row goes away.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DownloadRecord } from '../../storage/db';

const store = vi.hoisted(() => ({ records: [] as unknown[] }));
vi.mock('../../storage/db', async (original) => ({
  ...(await original<typeof import('../../storage/db')>()),
  listDownloads: vi.fn(async () => store.records),
}));
vi.mock('../../player/offline', () => ({
  episodeIdOf: (rec: DownloadRecord) => rec.episodeId ?? rec.id,
  removeCopy: vi.fn(async ({ id }: DownloadRecord) => {
    store.records = store.records.filter((r) => (r as DownloadRecord).id !== id);
  }),
  storageInfo: vi.fn(async () => ({ usageBytes: 0, quotaBytes: 0, downloadCount: 0, downloadBytes: 0 })),
}));
vi.mock('../confirm', () => ({ confirmDialog: vi.fn(async () => true) }));

import type { FeedRequest } from '../../feeds/types';
import { removeCopy } from '../../player/offline';
import { queue } from '../../state/queue';
import { subscriptions } from '../../storage/subscriptions';
import { confirmDialog } from '../confirm';
import { renderShell } from '../shell';
import type { View } from '../views';
import { initLibraryView } from './library';

const record = (n: number, feedId = 'rss:https://a.example.com/f'): DownloadRecord =>
  ({ id: 'd' + n, feedId, title: 'Ep ' + n, bytes: 1_500_000, addedAt: 100 - n }) as DownloadRecord;
const show = (n: number) => ({ id: String(n), name: 'Show ' + n, artist: '', art: '' });

const playEpisode = vi.fn<(req: FeedRequest, trackId: string) => void>();
const openQueue = vi.fn();
const openSearch = vi.fn();
let view: View;

const all = (sel: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(sel)];
const nth = (sel: string, i: number): HTMLElement => all(sel)[i] as HTMLElement;
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

async function press(sel: string, i: number): Promise<void> {
  nth(sel, i).focus();
  nth(sel, i).click();
  await settle();
}

beforeEach(async () => {
  vi.clearAllMocks();
  vi.mocked(confirmDialog).mockResolvedValue(true);
  store.records = [record(1), record(2), record(3, '')];
  subscriptions.set([show(1), show(2)]);
  queue.set([]);
  document.body.innerHTML = '<div id="app"></div>';
  renderShell(document.getElementById('app') as HTMLElement);
  view = initLibraryView({ openFeed: vi.fn(), playEpisode, openQueue, openSearch });
  view.onShow?.();
  await settle();
});

describe('a library with nothing in it', () => {
  it('offers the way to the first show', () => {
    subscriptions.set([]);
    nth('#lib-panel-subs .btn-primary', 0).click();
    expect(openSearch).toHaveBeenCalledOnce();
  });
});

describe('a show from a source the app no longer reads', () => {
  it('has no row, and stays stored', () => {
    const retired = { ...show(3), id: 'yt:channel:abc' };
    subscriptions.set([show(1), retired]);
    expect(all('.lib-sub-row').map((r) => r.dataset.key)).toEqual([show(1).id]);
    expect(subscriptions()).toContain(retired);
  });
});

describe('a downloaded episode', () => {
  it('is deleted only after a yes', async () => {
    vi.mocked(confirmDialog).mockResolvedValue(false);
    await press('.lib-dl-row [data-act="delete"]', 0);
    expect(confirmDialog).toHaveBeenCalledWith('confirm_delete_download');
    expect(removeCopy).not.toHaveBeenCalled();

    vi.mocked(confirmDialog).mockResolvedValue(true);
    await press('.lib-dl-row [data-act="delete"]', 0);
    expect(removeCopy).toHaveBeenCalledWith(expect.objectContaining({ id: 'd1' }));
  });

  it('hands the keyboard to the next one when it is deleted', async () => {
    await press('.lib-dl-row [data-act="delete"]', 0);
    expect(all('.lib-dl-row')).toHaveLength(2);
    expect(document.activeElement).toBe(nth('.lib-dl-row [data-act="delete"]', 0));
  });

  it('plays from its row, unless its show is not known', () => {
    nth('.lib-dl-row .row-open', 0).click();
    expect(playEpisode).toHaveBeenCalledWith({ kind: 'rss', url: 'https://a.example.com/f' }, 'd1');
    expect(nth('.lib-dl-row', 2).querySelector('.row-open')).toBeNull();
  });
});

describe('a subscription', () => {
  it('hands the keyboard to the next one, then to the tab', async () => {
    await press('.lib-sub-row [data-act="star"]', 0);
    expect(document.activeElement).toBe(nth('.lib-sub-row [data-act="star"]', 0));
    await press('.lib-sub-row [data-act="star"]', 0);
    expect(document.activeElement).toBe(document.getElementById('lib-tab-subs'));
  });
});

describe('the way to the queue', () => {
  it('is there with nothing playing, and counts what is in it', () => {
    const btn = nth('.lib-queue', 0);
    btn.click();
    expect(openQueue).toHaveBeenCalledTimes(1);
    expect(btn.querySelector<HTMLElement>('.lib-queue-count')?.hidden).toBe(true);

    queue.set([{ feedId: 'f', trackId: '1', title: 'Ep', feedName: '' }]);
    expect(btn.querySelector('.lib-queue-count')?.textContent).toBe('1');
    expect(btn.querySelector<HTMLElement>('.lib-queue-count')?.hidden).toBe(false);
  });
});
