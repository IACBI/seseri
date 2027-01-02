// @vitest-environment jsdom
/**
 * New-episode detection.
 *
 * Two failure modes matter more than anything else here, and both are about
 * announcing the wrong thing rather than missing something:
 *
 *   - A newly subscribed feed must announce NOTHING. A 600-episode archive
 *     arriving as 600 "new episodes" is not news, it is a wall, and it would
 *     also put 600 rows on Home.
 *   - A feed must not re-announce what it already announced. The sweep runs on
 *     every app open and on every return to the foreground.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Episode, ResolvedFeed, Subscription } from './types';

const resolveFeed = vi.hoisted(() => vi.fn());
const putCachedFeed = vi.hoisted(() => vi.fn(async (_feed: ResolvedFeed) => undefined));
const getCachedFeed = vi.hoisted(() =>
  vi.fn(async (_id: string): Promise<{ feed: ResolvedFeed } | undefined> => undefined),
);
const startDownload = vi.hoisted(() => vi.fn(async (_ep: unknown, _feedId: string) => 'ok'));

vi.mock('./resolve', () => ({ resolveFeed }));
vi.mock('../storage/db', () => ({
  putCachedFeed,
  getCachedFeed,
  listDownloads: async () => [],
}));
vi.mock('../player/download-jobs', () => ({ startDownload }));
let busyMs = 0;
vi.mock('./proxy-chain', async (original) => ({
  ...(await original<typeof import('./proxy-chain')>()),
  workerBusyMs: () => busyMs,
}));

import {
  CHECK_EVERY_MS,
  applyAppBadge,
  autoDownloadsSettled,
  clearInbox,
  dismissInboxItem,
  inbox,
  loadInbox,
  newSince,
  pendingInbox,
  sweepMessage,
  sweepSubscriptions,
} from './inbox';
import { applyEpisodeRemap } from './archive';
import { applyLang } from '../i18n';
import { historyKey } from '../storage/history-key';
import { loadPlayed, markPlayed } from '../storage/played';
import { loadProgress } from '../storage/progress';
import { DEFAULT_SETTINGS, settings } from '../state/settings';
import { subscriptions } from '../storage/subscriptions';

const NOW = 1_800_000_000_000;
const DAY = 86_400_000;
const MINUTE = 60_000;

function sub(id: string, name = 'Show ' + id): Subscription {
  return { id, name, artist: 'Host', art: 'https://img.example/' + id + '.jpg' };
}

/** `n` episodes, oldest first, one per day ending the day before `NOW`. */
function episodes(n: number, prefix = 'e'): Episode[] {
  return Array.from({ length: n }, (_, i) => ({
    trackId: `${prefix}${i}`,
    trackName: `Episode ${i}`,
    releaseDate: new Date(NOW - (n - i) * DAY).toUTCString(),
    episodeUrl: `https://cdn.example.com/${prefix}${i}.mp3`,
    trackTimeMillis: 600_000,
  }));
}

function feed(id: string, eps: Episode[]): ResolvedFeed {
  return {
    meta: { id, name: 'Show ' + id, artist: 'Host', art: 'https://img.example/' + id + '.jpg' },
    episodes: eps,
    limited: false,
  };
}

beforeEach(() => {
  localStorage.clear();
  loadProgress();
  loadPlayed();
  loadInbox();
  clearInbox();
  resolveFeed.mockReset();
  putCachedFeed.mockClear();
  getCachedFeed.mockReset();
  startDownload.mockClear();
  settings.set({ ...DEFAULT_SETTINGS });
});

describe('the first sight of a feed', () => {
  it('announces nothing and remembers where it starts', async () => {
    resolveFeed.mockResolvedValue(feed('f1', episodes(600)));

    const result = await sweepSubscriptions([sub('f1')], { now: NOW });

    expect(result.checked).toBe(1);
    expect(result.found).toBe(0);
    expect(inbox()).toEqual([]);
  });

  it('then announces only what appears after it', async () => {
    resolveFeed.mockResolvedValue(feed('f1', episodes(3)));
    await sweepSubscriptions([sub('f1')], { now: NOW });

    // Two more published since.
    const grown = [
      ...episodes(3),
      {
        trackId: 'e3',
        trackName: 'Episode 3',
        releaseDate: new Date(NOW + MINUTE).toUTCString(),
        episodeUrl: 'https://cdn.example.com/e3.mp3',
        trackTimeMillis: 600_000,
      },
      {
        trackId: 'e4',
        trackName: 'Episode 4',
        releaseDate: new Date(NOW + 2 * MINUTE).toUTCString(),
        episodeUrl: 'https://cdn.example.com/e4.mp3',
        trackTimeMillis: 600_000,
      },
    ];
    resolveFeed.mockResolvedValue(feed('f1', grown));

    const result = await sweepSubscriptions([sub('f1')], { now: NOW + CHECK_EVERY_MS + 1 });

    expect(result.found).toBe(2);
    expect(pendingInbox().map((i) => i.trackId).sort()).toEqual(['e3', 'e4']);
  });
});

describe('the sweep does not repeat itself', () => {
  it('skips a feed checked within the interval', async () => {
    resolveFeed.mockResolvedValue(feed('f1', episodes(2)));
    await sweepSubscriptions([sub('f1')], { now: NOW });
    resolveFeed.mockClear();

    const result = await sweepSubscriptions([sub('f1')], { now: NOW + 60_000 });

    expect(result.skipped).toBe(1);
    expect(resolveFeed).not.toHaveBeenCalled();
  });

  it('checks it again once the interval has passed', async () => {
    resolveFeed.mockResolvedValue(feed('f1', episodes(2)));
    await sweepSubscriptions([sub('f1')], { now: NOW });
    resolveFeed.mockClear();

    await sweepSubscriptions([sub('f1')], { now: NOW + CHECK_EVERY_MS + 1 });

    expect(resolveFeed).toHaveBeenCalledTimes(1);
  });

  it('forces a check when asked, however recent the last one', async () => {
    resolveFeed.mockResolvedValue(feed('f1', episodes(2)));
    await sweepSubscriptions([sub('f1')], { now: NOW });
    resolveFeed.mockClear();

    await sweepSubscriptions([sub('f1')], { now: NOW + 1000, force: true });

    expect(resolveFeed).toHaveBeenCalledTimes(1);
  });

  it('never adds the same episode twice', async () => {
    resolveFeed.mockResolvedValue(feed('f1', episodes(2)));
    await sweepSubscriptions([sub('f1')], { now: NOW });

    const grown = [
      ...episodes(2),
      {
        trackId: 'e2',
        trackName: 'Episode 2',
        releaseDate: new Date(NOW + MINUTE).toUTCString(),
        episodeUrl: 'https://cdn.example.com/e2.mp3',
        trackTimeMillis: 600_000,
      },
    ];
    resolveFeed.mockResolvedValue(feed('f1', grown));
    await sweepSubscriptions([sub('f1')], { now: NOW + CHECK_EVERY_MS + 1, force: true });
    // A second forced sweep with the same feed contents: the mark moved on, so
    // there is nothing after it any more.
    await sweepSubscriptions([sub('f1')], { now: NOW + 2 * CHECK_EVERY_MS, force: true });

    expect(inbox().filter((i) => i.trackId === 'e2')).toHaveLength(1);
  });
});

describe('failures are not news', () => {
  it('survives a feed that cannot be reached', async () => {
    resolveFeed.mockRejectedValue(new Error('fetch failed'));
    const result = await sweepSubscriptions([sub('f1')], { now: NOW });
    expect(result.found).toBe(0);
    expect(result).toMatchObject({ checked: 0, failed: 1 });
    expect(inbox()).toEqual([]);
  });

  it('keeps checking the rest when one feed is down', async () => {
    resolveFeed.mockImplementation(async (req: { kind: string; id?: string; url?: string }) => {
      if (req.id === 'f1') throw new Error('down');
      return feed(String(req.id), episodes(2, 'g'));
    });

    const result = await sweepSubscriptions([sub('f1'), sub('f2')], { now: NOW });

    // Both were attempted; the one that answered is a check, the one that did
    // not is a failure. It used to count as a check, so a sweep that reached
    // nothing reported "nothing new" with a straight face.
    expect(resolveFeed).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ checked: 1, failed: 1 });
  });

  it('gives up on a feed that never answers, and can sweep again afterwards', async () => {
    // Nothing below resolveFeed bounds a direct request: a quiet connection
    // kept `sweeping` set for good, so "Checking…" never ended and no later
    // sweep could start.
    resolveFeed.mockImplementation(
      (_req: unknown, opts: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          opts.signal?.addEventListener('abort', () =>
            reject(new DOMException('aborted', 'AbortError')),
          );
        }),
    );
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const sweep = sweepSubscriptions([sub('f1')], { now: NOW });
      await vi.advanceTimersByTimeAsync(30_001);
      expect(await sweep).toMatchObject({ checked: 0, failed: 1 });

      resolveFeed.mockReset();
      resolveFeed.mockResolvedValue(feed('f1', episodes(2)));
      const again = await sweepSubscriptions([sub('f1')], { now: NOW + 1, force: true });
      expect(again.checked).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignores a subscription from the retired YouTube source', async () => {
    const result = await sweepSubscriptions([sub('yt:channel:abc')], { now: NOW });
    expect(resolveFeed).not.toHaveBeenCalled();
    expect(result.checked).toBe(0);
    expect(result.failed).toBe(0);
  });
});

describe('a sweep the Worker has told to slow down', () => {
  afterEach(() => {
    busyMs = 0;
    vi.useRealTimers();
  });

  it('waits and asks again instead of calling the rest unreachable', async () => {
    vi.useFakeTimers();
    resolveFeed.mockImplementationOnce(async () => {
      busyMs = 30_000;
      throw new Error('fetch failed');
    });
    resolveFeed.mockResolvedValue(feed('f1', episodes(2)));

    const sweep = sweepSubscriptions([sub('f1')], { now: NOW });
    await vi.advanceTimersByTimeAsync(29_000);
    expect(resolveFeed).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await sweep).toMatchObject({ checked: 1, failed: 0 });
    expect(resolveFeed).toHaveBeenCalledTimes(2);
  });

  it('holds the other shows too, not only the one that was refused', async () => {
    vi.useFakeTimers();
    resolveFeed.mockImplementation(async (req: { id: string }) => {
      // Refused by the Worker, and answered by another route all the same.
      if (req.id === '1') busyMs = 30_000;
      return feed(req.id, episodes(1));
    });
    const ids = ['1', '2', '3', '4', '5', '6'];
    const sweep = sweepSubscriptions(ids.map((id) => sub(id)), { now: NOW });
    await vi.advanceTimersByTimeAsync(29_000);
    expect(resolveFeed.mock.calls.length).toBeLessThanOrEqual(3);
    busyMs = 0;
    await vi.advanceTimersByTimeAsync(1_000);
    expect((await sweep).checked).toBe(6);
  });

  it('asks a second time only', async () => {
    vi.useFakeTimers();
    busyMs = 30_000;
    resolveFeed.mockRejectedValue(new Error('fetch failed'));
    const sweep = sweepSubscriptions([sub('f1')], { now: NOW });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await sweep).toMatchObject({ checked: 0, failed: 1 });
    expect(resolveFeed).toHaveBeenCalledTimes(2);
  });
});

describe('a show that is no longer followed', () => {
  const grown = (): ResolvedFeed => feed('f1', [...episodes(2), ...episodes(1, 'new')]);

  it('takes its news with it, and announces nothing old when followed again', async () => {
    subscriptions.set([sub('f1'), sub('f2')]);
    resolveFeed.mockImplementation(async (req: { id: string }) => feed(req.id, episodes(2)));
    await sweepSubscriptions([sub('f1'), sub('f2')], { now: NOW });
    resolveFeed.mockImplementation(async (req: { id: string }) =>
      feed(req.id, [
        ...episodes(2),
        {
          trackId: req.id + '-new',
          trackName: 'New',
          releaseDate: new Date(NOW).toUTCString(),
          episodeUrl: 'https://cdn.example.com/new.mp3',
          trackTimeMillis: 1000,
        },
      ]),
    );
    const later = NOW + CHECK_EVERY_MS + 1;
    await sweepSubscriptions([sub('f1'), sub('f2')], { now: later });
    expect(inbox().map((i) => i.feedId).sort()).toEqual(['f1', 'f2']);

    subscriptions.set([sub('f2')]);
    expect(inbox().map((i) => i.feedId)).toEqual(['f2']);

    subscriptions.set([sub('f1'), sub('f2')]);
    resolveFeed.mockImplementation(async () => grown());
    await sweepSubscriptions([sub('f1')], { now: later + CHECK_EVERY_MS + 1, force: true });
    expect(inbox().map((i) => i.feedId)).toEqual(['f2']);
    subscriptions.set([]);
  });
});

describe('a show unfollowed while it is being checked', () => {
  it('stays gone, whether its answer was in yet or not', async () => {
    const both = [sub('f1'), sub('f2')];
    subscriptions.set(both);
    resolveFeed.mockImplementation(async (req: { id: string }) =>
      feed(req.id, episodes(1, req.id + '-')),
    );
    await sweepSubscriptions(both, { now: NOW });

    let answerF2: () => void = () => undefined;
    const held = new Promise<void>((r) => (answerF2 = r));
    resolveFeed.mockImplementation(async (req: { id: string }) => {
      if (req.id === 'f2') await held;
      return feed(req.id, episodes(3, req.id + '-'));
    });
    const sweep = sweepSubscriptions(both, { now: NOW + CHECK_EVERY_MS + 1 });
    await new Promise((r) => setTimeout(r, 5)); // f1 has answered, f2 has not
    subscriptions.set([]);
    answerF2();
    await sweep;

    expect(inbox()).toEqual([]);
    expect(JSON.parse(localStorage.getItem('pp_feed_seen') ?? '{}')).toEqual({});
  });
});

describe('a show unfollowed while "check now" waits for the running check', () => {
  it('is not looked at again', async () => {
    const both = [sub('f1'), sub('f2')];
    subscriptions.set(both);
    let answer: () => void = () => undefined;
    const held = new Promise<void>((r) => (answer = r));
    resolveFeed.mockImplementation(async (req: { id: string }) => {
      await held;
      return feed(req.id, episodes(1, req.id + '-'));
    });
    const automatic = sweepSubscriptions(both, { now: NOW });
    const manual = sweepSubscriptions(both, { now: NOW, force: true });
    subscriptions.set([sub('f2')]);
    answer();
    await Promise.all([automatic, manual]);

    expect(Object.keys(JSON.parse(localStorage.getItem('pp_feed_seen') ?? '{}'))).toEqual(['f2']);
    subscriptions.set([]);
  });
});

describe('an automatic download waiting its turn', () => {
  it('is not made for a show unfollowed meanwhile', async () => {
    const both = [sub('f1'), sub('f2')];
    settings.set({ ...settings(), autoDownload: 'always' });
    subscriptions.set(both);
    resolveFeed.mockImplementation(async (req: { id: string }) =>
      feed(req.id, episodes(1, req.id + '-')),
    );
    await sweepSubscriptions(both, { now: NOW });
    resolveFeed.mockImplementation(async (req: { id: string }) =>
      feed(req.id, episodes(2, req.id + '-')),
    );
    const from: string[] = [];
    startDownload.mockImplementation(async (_ep: unknown, feedId: string) => {
      from.push(feedId);
      subscriptions.set([sub(feedId)]); // the other one goes during this transfer
      return 'ok';
    });
    await sweepSubscriptions(both, { now: NOW + CHECK_EVERY_MS + 1 });
    await autoDownloadsSettled();
    expect(from).toHaveLength(1);
    subscriptions.set([]);
    startDownload.mockImplementation(async () => 'ok');
    settings.set({ ...DEFAULT_SETTINGS });
  });
});

describe('two shows with the same episode id', () => {
  it('hearing one leaves the other on the list', () => {
    inbox.set(
      ['f1', 'f2'].map((feedId) => ({
        feedId,
        trackId: '1',
        title: 'One',
        feedName: feedId,
        releaseDate: '',
        trackTimeMillis: 600_000,
        art: '',
        foundAt: NOW,
      })),
    );
    markPlayed(historyKey('1', 'f1'));
    expect(pendingInbox().map((i) => i.feedId)).toEqual(['f2']);
  });
});

describe('what the rail shows', () => {
  it('hides an episode that has been heard, wherever it was heard', async () => {
    // The played marks sync; the inbox does not. So an episode listened to on
    // another device stops being news here without anything else travelling.
    resolveFeed.mockResolvedValue(feed('f1', episodes(2)));
    await sweepSubscriptions([sub('f1')], { now: NOW });
    const grown = [
      ...episodes(2),
      {
        trackId: 'e2',
        trackName: 'Episode 2',
        releaseDate: new Date(NOW + MINUTE).toUTCString(),
        episodeUrl: 'https://cdn.example.com/e2.mp3',
        trackTimeMillis: 600_000,
      },
    ];
    resolveFeed.mockResolvedValue(feed('f1', grown));
    await sweepSubscriptions([sub('f1')], { now: NOW + CHECK_EVERY_MS + 1 });
    expect(pendingInbox()).toHaveLength(1);

    markPlayed('e2');

    expect(pendingInbox()).toHaveLength(0);
    // Still in the store, just not news: nothing was destroyed.
    expect(inbox()).toHaveLength(1);
  });

  it('drops a dismissed episode for good', async () => {
    resolveFeed.mockResolvedValue(feed('f1', episodes(1)));
    await sweepSubscriptions([sub('f1')], { now: NOW });
    resolveFeed.mockResolvedValue(
      feed('f1', [
        ...episodes(1),
        {
          trackId: 'e1',
          trackName: 'Episode 1',
          releaseDate: new Date(NOW + MINUTE).toUTCString(),
          episodeUrl: 'https://cdn.example.com/e1.mp3',
          trackTimeMillis: 600_000,
        },
      ]),
    );
    await sweepSubscriptions([sub('f1')], { now: NOW + CHECK_EVERY_MS + 1 });
    expect(pendingInbox()).toHaveLength(1);

    dismissInboxItem('f1', 'e1');

    expect(pendingInbox()).toHaveLength(0);
    expect(inbox()).toHaveLength(0);
  });

  it('survives a reload', async () => {
    resolveFeed.mockResolvedValue(feed('f1', episodes(1)));
    await sweepSubscriptions([sub('f1')], { now: NOW });
    resolveFeed.mockResolvedValue(
      feed('f1', [
        ...episodes(1),
        {
          trackId: 'e1',
          trackName: 'Fresh',
          releaseDate: new Date(NOW + MINUTE).toUTCString(),
          episodeUrl: 'https://cdn.example.com/e1.mp3',
          trackTimeMillis: 600_000,
        },
      ]),
    );
    await sweepSubscriptions([sub('f1')], { now: NOW + CHECK_EVERY_MS + 1 });

    loadInbox();

    expect(pendingInbox().map((i) => i.title)).toEqual(['Fresh']);
  });

  it('ignores junk in storage instead of throwing during boot', () => {
    localStorage.setItem('pp_inbox', '"not a list"');
    localStorage.setItem('pp_feed_seen', '[1,2,3]');
    expect(() => loadInbox()).not.toThrow();
    expect(inbox()).toEqual([]);
  });
});

/** `n` episodes out after `NOW`, oldest first, `every` minutes apart. */
function published(n: number, prefix = 'new', every = 1): Episode[] {
  return Array.from({ length: n }, (_, i) => ({
    trackId: `${prefix}${i}`,
    trackName: `New ${i}`,
    releaseDate: new Date(NOW + (i + 1) * every * MINUTE).toUTCString(),
    episodeUrl: `https://cdn.example.com/${prefix}${i}.mp3`,
    trackTimeMillis: 600_000,
  }));
}

/** Follow every show at two episodes, then sweep again once `fresh` are out. */
async function publishAll(fresh: Record<string, Episode[]>): Promise<void> {
  const subs = Object.keys(fresh).map((id) => sub(id));
  let out = false;
  resolveFeed.mockImplementation(async (req: { id?: string; url?: string }) => {
    const id = Object.keys(fresh).find((k) => JSON.stringify(req).includes(k)) ?? '';
    return feed(id, [...episodes(2, id + '-'), ...(out ? (fresh[id] ?? []) : [])]);
  });
  await sweepSubscriptions(subs, { now: NOW });
  out = true;
  await sweepSubscriptions(subs, { now: NOW + CHECK_EVERY_MS + 1 });
}

describe('the newest come first', () => {
  const ids = (): string[] => pendingInbox().map((i) => i.trackId);

  it('in the list on Home, across shows, whatever the ids look like', async () => {
    await publishAll({
      f1: published(3, 'a', 4), // out at 4, 8 and 12 minutes
      f2: published(2, 'z', 5), // out at 5 and 10
    });
    expect(ids()).toEqual(['a2', 'z1', 'a1', 'z0', 'a0']);
  });

  it('when the list overflows, so the oldest are the ones dropped', async () => {
    const many = published(210).map((e, i) => ({
      ...e,
      releaseDate: new Date(NOW + (i + 1) * 1000).toUTCString(),
    }));
    await publishAll({ f1: many });
    expect(inbox()).toHaveLength(200);
    expect(ids()[0]).toBe('new209');
    expect(ids().at(-1)).toBe('new10');
  });

  it('by the show’s own numbering when a season is out on one date', async () => {
    const at = new Date(NOW + MINUTE).toUTCString();
    const season = published(3).map((e, i) => ({ ...e, releaseDate: at, season: 1, episode: i + 1 }));
    await publishAll({ f1: [season[2]!, season[0]!, season[1]!] });
    expect(ids()).toEqual(['new2', 'new1', 'new0']);
  });

  it('and a show without dates after those that have them, in its own order', async () => {
    const undated = (n: number): Episode[] =>
      published(n, 'u').map((e) => ({ ...e, releaseDate: '' })).reverse(); // as such feeds are
    let out = false;
    resolveFeed.mockImplementation(async (req: unknown) =>
      JSON.stringify(req).includes('f1')
        ? feed('f1', undated(out ? 3 : 1))
        : feed('f2', [...episodes(2), ...(out ? published(1, 'z') : [])]),
    );
    const subs = [sub('f1'), sub('f2')];
    await sweepSubscriptions(subs, { now: NOW });
    out = true;
    await sweepSubscriptions(subs, { now: NOW + CHECK_EVERY_MS + 1 });
    expect(ids()).toEqual(['z0', 'u2', 'u1']);
  });
});

describe('auto-download', () => {
  const publishSettled = async (...args: Parameters<typeof publishAll>): Promise<void> => {
    await publishAll(...args);
    await autoDownloadsSettled();
  };
  const publish = (n: number): Promise<void> => publishSettled({ f1: published(n) });
  const downloaded = (): string[] =>
    (startDownload.mock.calls as unknown as Array<[Episode, string]>).map((c) =>
      String(c[0].trackId),
    );

  it('downloads nothing while the setting is off — which is the default', async () => {
    await publish(3);
    expect(startDownload).not.toHaveBeenCalled();
  });

  it('downloads what the sweep found when asked to', async () => {
    settings.set({ ...DEFAULT_SETTINGS, autoDownload: 'always' });
    await publish(3);
    expect(startDownload).toHaveBeenCalledTimes(3);
    // Newest first: if the connection goes, that is the one to have.
    expect(downloaded()).toEqual(['new2', 'new1', 'new0']);
  });

  it('caps how many it starts at once', async () => {
    // A show that publishes daily, opened after a holiday, would otherwise
    // start thirty transfers at the same moment.
    settings.set({ ...DEFAULT_SETTINGS, autoDownload: 'always' });
    await publish(12);
    expect(startDownload).toHaveBeenCalledTimes(5);
  });

  it('spends the cap on the newest, not on the oldest', async () => {
    settings.set({ ...DEFAULT_SETTINGS, autoDownload: 'always' });
    await publish(12);
    expect(downloaded()).toEqual(['new11', 'new10', 'new9', 'new8', 'new7']);
  });

  it('picks the newest across all shows, not show by show', async () => {
    settings.set({ ...DEFAULT_SETTINGS, autoDownload: 'always' });
    await publishSettled({ f1: published(8, 'daily'), f2: published(1, 'weekly', 20) });
    expect(downloaded()).toEqual(['weekly0', 'daily7', 'daily6', 'daily5', 'daily4']);
  });

  it('takes a serial from its earliest new episode, as it is heard', async () => {
    settings.set({ ...DEFAULT_SETTINGS, autoDownload: 'always' });
    getCachedFeed.mockImplementation(async (id: string) => ({
      feed: { ...feed(id, []), serial: id === 'f1' },
    }));
    // A season at once, and one newer episode of an ordinary show.
    await publishSettled({ f1: published(8, 's'), f2: published(1, 'talk', 20) });
    expect(downloaded()).toEqual(['talk0', 's0', 's1', 's2', 's3']);
  });

  it('respects the connection, not just the setting', async () => {
    settings.set({ ...DEFAULT_SETTINGS, autoDownload: 'wifi' });
    vi.stubGlobal('navigator', { ...navigator, connection: { type: 'cellular' } });
    await publish(2);
    expect(startDownload).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('does not hold up the answer to "check now"', async () => {
    settings.set({ ...DEFAULT_SETTINGS, autoDownload: 'always' });
    let arrive = (_: string): void => undefined;
    startDownload.mockImplementationOnce(() => new Promise((r) => (arrive = r)));
    await publishAll({ f1: published(2) });

    // The sweep is over with the first transfer still running.
    await vi.waitFor(() => expect(startDownload).toHaveBeenCalledTimes(1));
    expect(pendingInbox()).toHaveLength(2);
    arrive('ok');
    await autoDownloadsSettled();
    expect(startDownload).toHaveBeenCalledTimes(2);
  });

  it('still records what it found when a download fails', async () => {
    settings.set({ ...DEFAULT_SETTINGS, autoDownload: 'always' });
    startDownload.mockRejectedValue(new Error('no space'));
    await publish(2);
    // The news survives the transfer: the rail is the point, the copy is a
    // convenience.
    expect(pendingInbox().map((i) => i.trackId).sort()).toEqual(['new0', 'new1']);
  });
});

describe('warming the cache', () => {
  it('stores every feed it fetched, so opening the show is instant', async () => {
    resolveFeed.mockResolvedValue(feed('f1', episodes(2)));
    await sweepSubscriptions([sub('f1')], { now: NOW });
    await vi.waitFor(() => expect(putCachedFeed).toHaveBeenCalledTimes(1));
  });

  it('asks for episodes only, not the show-level extras', async () => {
    resolveFeed.mockResolvedValue(feed('f1', episodes(2)));
    await sweepSubscriptions([sub('f1')], { now: NOW });
    expect(resolveFeed.mock.calls[0]?.[1]).toMatchObject({ showExtras: false });
  });

  it('keeps the description and show type that opening the show stored', async () => {
    // Otherwise a serial would paint newest-first from the cache after a sweep.
    getCachedFeed.mockResolvedValue({
      feed: { ...feed('f1', episodes(1)), about: 'A show about things', serial: true },
    });
    resolveFeed.mockResolvedValue(feed('f1', episodes(2)));
    await sweepSubscriptions([sub('f1')], { now: NOW });
    await vi.waitFor(() => expect(putCachedFeed).toHaveBeenCalledTimes(1));
    const stored = putCachedFeed.mock.calls[0]![0];
    expect(stored.episodes).toHaveLength(2);
    expect(stored.about).toBe('A show about things');
    expect(stored.serial).toBe(true);
  });
});

describe('newSince', () => {
  const list = episodes(5);

  it('takes everything after the remembered id', () => {
    expect(newSince(list, { at: 0, newest: 'e2' }).map((e) => e.trackId)).toEqual(['e3', 'e4']);
  });

  it('is empty when the remembered id is still the newest', () => {
    expect(newSince(list, { at: 0, newest: 'e4' })).toEqual([]);
  });

  it('falls back to dates when the remembered id is gone', () => {
    // A feed that rotates its window, or one whose ids changed with the
    // Apple→RSS archive switch.
    const cutoff = NOW - 2.5 * DAY;
    expect(newSince(list, { at: cutoff, newest: 'vanished' }).map((e) => e.trackId)).toEqual([
      'e3',
      'e4',
    ]);
  });

  it('announces nothing from an undated feed whose id is gone', () => {
    // Guessing here would mean re-announcing a whole archive.
    const undated = list.map((e) => ({ ...e, releaseDate: '' }));
    expect(newSince(undated, { at: 0, newest: 'vanished' })).toEqual([]);
  });

  it('handles an empty feed', () => {
    expect(newSince([], { at: 0, newest: 'e1' })).toEqual([]);
  });
});

describe('applyAppBadge', () => {
  it('sets the count and clears it at zero', () => {
    const setAppBadge = vi.fn(async () => undefined);
    const clearAppBadge = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { setAppBadge, clearAppBadge });

    applyAppBadge(3);
    expect(setAppBadge).toHaveBeenCalledWith(3);

    applyAppBadge(0);
    expect(clearAppBadge).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('is a no-op where the platform has no badge', () => {
    vi.stubGlobal('navigator', {});
    expect(() => applyAppBadge(2)).not.toThrow();
    vi.unstubAllGlobals();
  });
});

describe('what "check now" says', () => {
  beforeEach(() => applyLang('en'));

  const r = (found: number, checked: number, failed: number) => ({
    found,
    checked,
    failed,
    skipped: 0,
  });

  it('says nothing is new only when it could look', () => {
    expect(sweepMessage(r(0, 3, 0))).toEqual(['Nothing new.', 'info']);
  });

  it('is an error, not "nothing new", when no feed could be reached', () => {
    expect(sweepMessage(r(0, 0, 3))).toEqual(['3 shows could not be reached', 'error']);
  });

  it('names the unreachable ones beside a partial answer', () => {
    expect(sweepMessage(r(0, 2, 1))).toEqual([
      'Nothing new. · 1 show could not be reached',
      'info',
    ]);
    expect(sweepMessage(r(2, 2, 1))).toEqual([
      '2 new episodes · 1 show could not be reached',
      'info',
    ]);
  });
});

describe('a sweep that is already running', () => {
  const later = NOW + CHECK_EVERY_MS + 1;

  function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
    let resolve!: (v: T) => void;
    const promise = new Promise<T>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  }

  const published = (): ResolvedFeed =>
    feed('f1', [
      ...episodes(2),
      {
        trackId: 'e2',
        trackName: 'Episode 2',
        releaseDate: new Date(NOW + MINUTE).toUTCString(),
        episodeUrl: 'https://cdn.example.com/e2.mp3',
        trackTimeMillis: 600_000,
      },
    ]);

  /** f1 is known up to e1; its next fetch parks on the returned gate. */
  async function parkedSweep(): Promise<{ resolve: (v: ResolvedFeed) => void }> {
    resolveFeed.mockResolvedValue(feed('f1', episodes(2)));
    await sweepSubscriptions([sub('f1')], { now: NOW });
    resolveFeed.mockReset();
    const gate = deferred<ResolvedFeed>();
    resolveFeed.mockReturnValueOnce(gate.promise);
    resolveFeed.mockResolvedValue(published());
    return gate;
  }

  it('is waited for by "check now", which then looks again instead of reporting nothing', async () => {
    const gate = await parkedSweep();

    const automatic = sweepSubscriptions([sub('f1')], { now: later });
    const manual = sweepSubscriptions([sub('f1')], { now: later, force: true });
    // Never two fetches at once: they would announce the same episodes twice.
    expect(resolveFeed).toHaveBeenCalledTimes(1);

    gate.resolve(published());
    const [autoResult, manualResult] = await Promise.all([automatic, manual]);

    expect(autoResult.found).toBe(1);
    // It used to resolve at once with every counter at zero, which the toast
    // rendered as "Nothing new." while the rail filled in behind it.
    expect(manualResult).toMatchObject({ found: 1, checked: 1, failed: 0 });
    expect(sweepMessage(manualResult)[0]).not.toBe('Nothing new.');
    // Forced, so it asked again rather than trusting the interval-throttled pass.
    expect(resolveFeed).toHaveBeenCalledTimes(2);
    expect(inbox().filter((i) => i.trackId === 'e2')).toHaveLength(1);
  });

  it('is joined, not repeated, by a second manual check', async () => {
    const gate = await parkedSweep();

    const first = sweepSubscriptions([sub('f1')], { now: later, force: true });
    const second = sweepSubscriptions([sub('f1')], { now: later, force: true });
    gate.resolve(published());
    const [a, b] = await Promise.all([first, second]);

    expect(resolveFeed).toHaveBeenCalledTimes(1);
    expect(a).toEqual(b);
    expect(a.found).toBe(1);
  });

  it('is joined by an automatic sweep that arrives during a manual one', async () => {
    const gate = await parkedSweep();

    const manual = sweepSubscriptions([sub('f1')], { now: later, force: true });
    const automatic = sweepSubscriptions([sub('f1')], { now: later });
    gate.resolve(published());
    const [m, a] = await Promise.all([manual, automatic]);

    expect(resolveFeed).toHaveBeenCalledTimes(1);
    expect(a).toEqual(m);
  });

  it('lets the next sweep start normally once it has finished', async () => {
    const gate = await parkedSweep();
    const running = sweepSubscriptions([sub('f1')], { now: later });
    gate.resolve(published());
    await running;

    resolveFeed.mockClear();
    await sweepSubscriptions([sub('f1')], { now: later + 1000, force: true });
    expect(resolveFeed).toHaveBeenCalledTimes(1);
  });
});

describe('one slow host', () => {
  it('holds up one of the three lanes, not the shows behind it', async () => {
    let release: () => void = () => undefined;
    const slow = new Promise<void>((r) => (release = r));
    let active = 0;
    let most = 0;
    const asked: string[] = [];
    resolveFeed.mockImplementation(async (req: { id: string }) => {
      asked.push(req.id);
      most = Math.max(most, ++active);
      await (req.id === '1' ? slow : new Promise((r) => setTimeout(r, 1)));
      active--;
      return feed(req.id, episodes(1, 'e' + req.id + '-'));
    });
    const ids = ['1', '2', '3', '4', '5', '6', '7'];
    const sweep = sweepSubscriptions(ids.map((id) => sub(id)), { now: NOW });
    try {
      await vi.waitFor(() => expect(asked).toEqual(ids));
    } finally {
      release();
    }
    expect((await sweep).checked).toBe(7);
    expect(most).toBe(3);
  });

  it('does not change the order the new episodes are listed in', async () => {
    const ids = ['1', '2', '3', '4'];
    const answer = (n: number) => async (req: { id: string }) => {
      await new Promise((r) => setTimeout(r, req.id === '1' ? 20 : 0));
      return feed(req.id, episodes(n, `s${req.id}-`));
    };
    resolveFeed.mockImplementation(answer(1));
    await sweepSubscriptions(ids.map((id) => sub(id)), { now: NOW });
    resolveFeed.mockImplementation(answer(2));
    await sweepSubscriptions(ids.map((id) => sub(id)), { now: NOW + 1, force: true });
    expect(inbox().map((i) => i.feedId)).toEqual(ids);
  });
});

describe('an episode dated in the future', () => {
  it('does not hide what is published before that date, and is announced on it', async () => {
    const typo: Episode = {
      ...(episodes(1, 'typo')[0] as Episode),
      releaseDate: new Date(NOW + 300 * DAY).toUTCString(),
    };
    const ids = () => inbox().map((i) => i.trackId).sort();
    const sweepAt = async (eps: Episode[], now: number) => {
      resolveFeed.mockResolvedValue(feed('f1', eps));
      await sweepSubscriptions([sub('f1')], { now, force: true });
    };
    const four = [...episodes(3), { ...(episodes(1, 'n')[0] as Episode), releaseDate: new Date(NOW + MINUTE).toUTCString() }];

    await sweepAt([...episodes(3), typo], NOW);
    expect(ids()).toEqual([]);
    await sweepAt([...four, typo], NOW + DAY);
    expect(ids()).toEqual(['n0']);
    await sweepAt([...four, typo], NOW + 301 * DAY);
    expect(ids()).toEqual(['n0', 'typo0']);
  });
});

describe('when a show switches to its own feed’s ids', () => {
  it('keeps listing what was found, and does not announce it again', async () => {
    resolveFeed.mockResolvedValue(feed('1', episodes(3)));
    await sweepSubscriptions([sub('1')], { now: NOW });
    resolveFeed.mockResolvedValue(feed('1', episodes(4)));
    await sweepSubscriptions([sub('1')], { now: NOW + CHECK_EVERY_MS + 1 });
    expect(inbox().map((i) => i.trackId)).toEqual(['e3']);

    await applyEpisodeRemap('1', [['e3', 'g3']]);
    expect(inbox().map((i) => i.trackId)).toEqual(['g3']);

    resolveFeed.mockResolvedValue(feed('1', episodes(4, 'g')));
    await sweepSubscriptions([sub('1')], { now: NOW + 2 * CHECK_EVERY_MS + 2 });
    expect(inbox().map((i) => i.trackId)).toEqual(['g3']);
  });
});

describe('another window', () => {
  it('dismissing an episode there removes it here', async () => {
    resolveFeed.mockResolvedValue(feed('1', episodes(3)));
    await sweepSubscriptions([sub('1')], { now: NOW });
    resolveFeed.mockResolvedValue(feed('1', episodes(4)));
    await sweepSubscriptions([sub('1')], { now: NOW + CHECK_EVERY_MS + 1 });
    expect(inbox()).toHaveLength(1);

    localStorage.setItem('pp_inbox', '[]');
    window.dispatchEvent(new StorageEvent('storage', { key: 'pp_inbox' }));
    expect(inbox()).toEqual([]);
  });
});
