// @vitest-environment jsdom
/**
 * What browsing back to the playing show does to the list being played.
 *
 * A refresh of that show replaced the playing list with the one on screen, in
 * the default order and under whatever filter was typed for another show. Next
 * and auto-next then walked a different list than the one the listener started.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CachedFeed } from '../storage/db';

const cache = vi.hoisted(() => new Map<string, unknown>());
const saved = vi.hoisted(() => [] as unknown[]);
vi.mock('../storage/db', async (original) => ({
  ...(await original<typeof import('../storage/db')>()),
  getCachedFeed: async (id: string) => cache.get(id),
  putCachedFeed: async (feed: CachedFeed['feed']) => void cache.set(feed.meta.id, { feed }),
  putResume: async () => undefined,
  getDownload: async () => undefined,
  getResume: async () => undefined,
  listDownloads: async () => saved,
}));
vi.mock('./toast', () => ({ toast: vi.fn() }));

import { audio } from '../player/engine';
import { playing } from '../player/session';
import { clearQueue } from '../state/queue';
import { DEFAULT_SETTINGS, settings } from '../state/settings';
import { loadPlayed, markPlayed } from '../storage/played';
import { createPlaybackController } from './playback-controller';
import { t } from '../i18n';
import { toast } from './toast';
import { setLastPlayed } from '../storage/progress';

const A = 'https://feeds.example.com/a';
const B = 'https://feeds.example.com/b';

function feedXml(ids: string[]): string {
  const items = ids.map(
    (id, i) => `<item><title>Part ${id}</title><guid>${id}</guid>
      <pubDate>Mon, 0${i + 1} Jan 2024 00:00:00 GMT</pubDate>
      <enclosure url="https://cdn.example.com/${id}.mp3" type="audio/mpeg"/></item>`,
  );
  return `<?xml version="1.0"?><rss version="2.0"><channel><title>S</title>${items.join('')}</channel></rss>`;
}

const bodies = new Map<string, string>();
/** Holds back the network's answer until released, when set. */
let gate: Promise<void> | null = null;

async function waitFor(pred: () => boolean, label: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (pred()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('timed out waiting for: ' + label);
}

let ctl: ReturnType<typeof createPlaybackController>;

beforeEach(() => {
  localStorage.clear();
  loadPlayed();
  clearQueue();
  cache.clear();
  saved.length = 0;
  gate = null;
  bodies.set(A, feedXml(['a1', 'a2', 'a3']));
  bodies.set(B, feedXml(['b1', 'b2']));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      await gate;
      for (const [feed, xml] of bodies) {
        if (String(url).includes(encodeURIComponent(feed)) || String(url).includes(feed)) {
          return new Response(xml, { status: 200 });
        }
      }
      return new Response('', { status: 404 });
    }),
  );
  settings.set({ ...DEFAULT_SETTINGS, allowPublicProxies: true, defaultSort: 'asc' });
  playing.set(null);
  audio.removeAttribute('src');
  ctl = createPlaybackController();
});

afterEach(() => {
  ctl.reset();
  vi.unstubAllGlobals();
  settings.set({ ...DEFAULT_SETTINGS });
});

const ids = (list: readonly { trackId: string | number }[] = []): string[] =>
  list.map((e) => String(e.trackId));

/** Open a feed and let both the stored copy and the network's answer land. */
async function open(url: string): Promise<void> {
  ctl.openFeed({ kind: 'rss', url });
  await waitFor(
    () => ctl.session().meta?.id === 'rss:' + url && ctl.session().status.kind === 'ok',
    url + ' to list',
  );
  await new Promise((r) => setTimeout(r, 40));
}

async function play(trackId: string): Promise<void> {
  ctl.playEpisode(ids(ctl.session().filtered).indexOf(trackId), false);
  await waitFor(() => audio.src.includes(trackId + '.mp3'), trackId + ' to load');
}

describe('browsing back to the show that is playing', () => {
  it('keeps the order the listener started it in', async () => {
    await open(A);
    ctl.toggleSort();
    await play('a2');
    await open(B);
    await open(A);

    expect(ids(playing()?.episodes)).toEqual(['a3', 'a2', 'a1']);
    ctl.next();
    expect(playing()?.trackId).toBe('a1');
  });

  it('is not narrowed by text typed for another show', async () => {
    await open(A);
    await play('a1');
    await open(B);
    ctl.setFilter('a1');
    await open(A);

    expect(ids(ctl.session().filtered)).toEqual(['a1']);
    expect(ids(playing()?.episodes)).toEqual(['a1', 'a2', 'a3']);
  });

  it('still picks up an episode published meanwhile, in its place', async () => {
    await open(A);
    ctl.toggleSort();
    await play('a2');
    await open(B);
    bodies.set(A, feedXml(['a1', 'a2', 'a3', 'a4']));
    await open(A);

    expect(ids(playing()?.episodes)).toEqual(['a4', 'a3', 'a2', 'a1']);
    expect(playing()?.index).toBe(2);
  });

  it('keeps a list started under a filter to what that filter let through', async () => {
    await open(A);
    markPlayed('a2');
    ctl.setFilterMode('unplayed');
    await play('a1');
    markPlayed('a1'); // heard since, and still the way back from the next one
    await open(B);
    ctl.setFilterMode('all');
    await open(A);

    expect(ids(playing()?.episodes)).toEqual(['a1', 'a3']);
  });
});

describe('flipping the order while the stored copy is being refreshed', () => {
  it('is not undone by the network answer', async () => {
    await open(A);
    await open(B);
    let release = (): void => undefined;
    gate = new Promise((r) => (release = r));
    ctl.openFeed({ kind: 'rss', url: A });
    await waitFor(() => ctl.session().filtered.length === 3, 'the stored copy');
    ctl.toggleSort();

    bodies.set(A, feedXml(['a1', 'a2', 'a3', 'a4']));
    release();
    await waitFor(() => ctl.session().filtered.length === 4, 'the network answer');

    expect(ids(ctl.session().filtered)).toEqual(['a4', 'a3', 'a2', 'a1']);
    expect(ctl.session().sortAsc).toBe(false);
  });
});

describe('an episode newer than the list on screen', () => {
  beforeEach(() => vi.mocked(toast).mockClear());

  it('is looked for in the feed, and the list keeps the order it was given', async () => {
    await open(A);
    ctl.toggleSort();
    bodies.set(A, feedXml(['a1', 'a2', 'a3', 'a4']));
    ctl.openAndPlay({ kind: 'rss', url: A }, 'a4', { autoplay: false });

    await waitFor(() => playing()?.trackId === 'a4', 'the new episode');
    expect(ids(ctl.session().filtered)).toEqual(['a4', 'a3', 'a2', 'a1']);
    expect(toast).not.toHaveBeenCalled();
  });

  it('is reported when the feed cannot be reached, and the list stays', async () => {
    await open(A);
    bodies.delete(A);
    ctl.openAndPlay({ kind: 'rss', url: A }, 'a4', { autoplay: false });

    await waitFor(() => vi.mocked(toast).mock.calls.length > 0, 'the message');
    expect(ids(ctl.session().filtered)).toEqual(['a1', 'a2', 'a3']);
    expect(ctl.session().status.kind).toBe('ok');
  });
});

describe('a choice made while another episode is being looked for', () => {
  it('is the one that stands', async () => {
    await open(A);
    bodies.set(A, feedXml(['a1', 'a2', 'a3', 'a4']));
    let release = (): void => undefined;
    gate = new Promise((r) => (release = r));
    ctl.openAndPlay({ kind: 'rss', url: A }, 'a4', { autoplay: false });
    await play('a2');
    release();
    await waitFor(() => ctl.session().episodes.length === 4, 'the refreshed list');

    expect(playing()?.trackId).toBe('a2');
  });
});

describe('without a connection', () => {
  const copyOf = (feed: string, id: string) => ({
    id,
    feedId: 'rss:' + feed,
    title: 'Part ' + id,
    bytes: 1,
    addedAt: 1,
    episode: {
      trackId: id,
      trackName: 'Part ' + id,
      releaseDate: 'Mon, 01 Jan 2024 00:00:00 GMT',
      episodeUrl: `https://cdn.example.com/${id}.mp3`,
      trackTimeMillis: 0,
    },
  });
  beforeEach(() => vi.mocked(toast).mockClear());

  it('finds a new episode in the copy the background check stored', async () => {
    await open(A);
    const fresh = structuredClone(cache.get('rss:' + A)) as CachedFeed;
    fresh.feed.episodes = [
      ...fresh.feed.episodes,
      { ...copyOf(A, 'a4').episode, releaseDate: 'Thu, 04 Jan 2024 00:00:00 GMT' },
    ];
    cache.set('rss:' + A, fresh);
    bodies.clear();
    ctl.openAndPlay({ kind: 'rss', url: A }, 'a4', { autoplay: false });

    await waitFor(() => playing()?.trackId === 'a4', 'the new episode');
    expect(toast).not.toHaveBeenCalled();
  });

  it('finds a downloaded one even when that copy is gone', async () => {
    await open(A);
    cache.clear();
    bodies.clear();
    saved.push(copyOf(A, 'a9'));
    ctl.openAndPlay({ kind: 'rss', url: A }, 'a9', { autoplay: false });

    await waitFor(() => playing()?.trackId === 'a9', 'the saved episode');
    expect(ctl.session().episodes).toHaveLength(4);
    expect(toast).not.toHaveBeenCalled();
  });

  it('a show with nothing stored but its downloads lists those', async () => {
    bodies.clear();
    saved.push(copyOf(B, 'b9'));
    ctl.openAndPlay({ kind: 'rss', url: B }, 'b9', { autoplay: false });

    await waitFor(() => playing()?.trackId === 'b9', 'the saved episode');
    expect(ids(ctl.session().filtered)).toEqual(['b9']);
    expect(toast).not.toHaveBeenCalled();
  });

  it('such a show is read again when it is opened after the connection is back', async () => {
    bodies.clear();
    saved.push(copyOf(B, 'b9'));
    await open(B);
    expect(toast).toHaveBeenCalledTimes(1);
    bodies.set(B, feedXml(['b1', 'b2']));
    ctl.openFeed({ kind: 'rss', url: B });
    await waitFor(() => ctl.session().episodes.length === 3, 'the whole show');
  });

  it('an episode that is not among the downloads is out of reach, not missing', async () => {
    bodies.clear();
    saved.push(copyOf(B, 'b9'));
    ctl.openAndPlay({ kind: 'rss', url: B }, 'b1', { autoplay: false });
    await waitFor(() => vi.mocked(toast).mock.calls.length > 0, 'the message');
    await new Promise((r) => setTimeout(r, 30));

    expect(toast).toHaveBeenCalledTimes(1);
    expect(vi.mocked(toast).mock.calls[0]?.[0]).not.toBe(t('ep_not_found'));
    expect(playing()).toBeNull();
  });
});

describe('resuming where the listener left off', () => {
  it('belongs to the show it was asked for', async () => {
    setLastPlayed('rss:' + B, 'b1');
    let release = (): void => undefined;
    gate = new Promise((r) => (release = r));
    ctl.openFeed({ kind: 'rss', url: A });
    ctl.resumeLastPlayed(); // A has nothing to resume, and has not loaded yet
    ctl.openFeed({ kind: 'rss', url: B });
    release();
    gate = null;
    await waitFor(() => ctl.session().status.kind === 'ok', 'the other show');

    expect(playing()).toBeNull();
  });

  it('happens as soon as that show lists', async () => {
    setLastPlayed('rss:' + B, 'b2');
    ctl.openFeed({ kind: 'rss', url: B });
    ctl.resumeLastPlayed();
    await waitFor(() => playing()?.trackId === 'b2', 'the remembered episode');
  });
});
