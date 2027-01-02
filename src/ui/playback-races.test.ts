// @vitest-environment jsdom
/**
 * Playback being interrupted half-way through something.
 *
 * Loading a source is not instant, and for as long as it takes the element is
 * paused, at zero, at normal speed, and says none of that with an event. A
 * button pressed in that window, an episode that ends, a lookup that comes back
 * late: each one used to be answered from the element, and each got it wrong.
 *
 * One controller serves the whole file. Its engine listeners last as long as
 * the page, so a second one would answer the same events as the first.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const lookup = vi.hoisted(() => ({
  impl: (_id: string): Promise<string | null> => Promise.resolve(null),
  saved: new Set<string>(),
}));
vi.mock('../player/offline', async (original) => ({
  ...(await original<typeof import('../player/offline')>()),
  offlineAudioUrl: (id: string) => lookup.impl(id),
  isDownloaded: async (id: string) => lookup.saved.has(id),
}));
vi.mock('../player/prefetch', () => ({
  initPrefetch: () => undefined,
  prefetchEpisode: () => undefined,
}));
vi.mock('./toast', () => ({ toast: vi.fn(), initToast: () => undefined }));

import type { Episode } from '../feeds/types';
import { createPlaybackController } from './playback-controller';
import { toast } from './toast';
import { t } from '../i18n';
import { audio } from '../player/engine';
import { initMediaSession } from '../player/media-session';
import { userWantsPlayback } from '../player/recovery';
import { playing } from '../player/session';
import { clearQueue, enqueue, queue, removeFromQueue } from '../state/queue';
import { DEFAULT_SETTINGS, settings } from '../state/settings';
import { historyKey } from '../storage/history-key';
import { clearPlayed, isPlayed } from '../storage/played';
import { getProgress } from '../storage/progress';

const FEED = 'https://feeds.example.com/races';
const ITUNES = 'itunes.apple.com';

function feedXml(ids: string[]): string {
  const items = ids
    .map(
      (id, i) => `<item><title>ep ${id}</title><guid>${id}</guid>
        <pubDate>Mon, 0${i + 1} Jan 2024 00:00:00 GMT</pubDate>
        <enclosure url="https://cdn.example.com/${id}.mp3" type="audio/mpeg"/></item>`,
    )
    .join('');
  return `<?xml version="1.0"?><rss version="2.0"><channel><title>Show</title>${items}</channel></rss>`;
}

/** What the network answers, by feed address. */
const feeds = new Map<string, () => Response | Promise<Response>>();

async function waitFor(pred: () => boolean, label: string): Promise<void> {
  for (let i = 0; i < 2000; i++) {
    if (pred()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error('timed out waiting for: ' + label);
}
const settle = (ms = 30): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** The lock screen's buttons, as the browser would call them. */
const lockScreen: Partial<Record<MediaSessionAction, () => void>> = {};
const mediaSession = {
  playbackState: 'none',
  metadata: null as unknown,
  setActionHandler: (name: MediaSessionAction, fn: () => void) => {
    lockScreen[name] = fn;
  },
};
vi.stubGlobal('MediaMetadata', class {});
Object.defineProperty(navigator, 'mediaSession', { configurable: true, value: mediaSession });

const ctl = createPlaybackController();
initMediaSession({
  seekBack: () => undefined,
  seekForward: () => undefined,
  prevTrack: () => ctl.prev(),
  nextTrack: () => ctl.next(),
  seekTo: () => undefined,
  stop: () => ctl.reset(),
});

// An element that behaves as the HTML standard says, which jsdom's does not.
let at = 0;
let rate = 1;
let paused = true;
const play = vi.fn(() => {
  if (audio.error) return Promise.reject(new DOMException('', 'NotSupportedError'));
  if (paused) {
    paused = false;
    audio.dispatchEvent(new Event('play'));
  }
  return Promise.resolve();
});
function prop(name: string, descriptor: PropertyDescriptor): void {
  Object.defineProperty(audio, name, { configurable: true, ...descriptor });
}
function setError(code: number | null): void {
  prop('error', { value: code === null ? null : { code } });
}
prop('currentTime', {
  get: () => at,
  set: (v: number) => {
    at = v;
  },
});
prop('playbackRate', {
  get: () => rate,
  set: (v: number) => {
    rate = v;
  },
});
prop('paused', { get: () => paused });
prop('duration', { get: () => 600 });
prop('seekable', { get: () => ({ length: 1, start: () => 0, end: () => 600 }) });
audio.play = play;
audio.pause = () => {
  if (paused) return;
  paused = true;
  audio.dispatchEvent(new Event('pause'));
};
audio.load = () => {
  paused = true;
  at = 0;
  rate = 1;
  setError(null);
};
URL.revokeObjectURL = vi.fn();

beforeEach(async () => {
  feeds.clear();
  feeds.set(FEED, () => new Response(feedXml(['s1', 's2', 's3']), { status: 200 }));
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL) => {
      for (const [feed, answer] of feeds) {
        const seen = String(url);
        if (seen.includes(feed) || seen.includes(encodeURIComponent(feed))) return answer();
      }
      return new Response('', { status: 404 });
    }),
  );
  settings.set({
    ...DEFAULT_SETTINGS,
    allowPublicProxies: true,
    defaultSort: 'asc',
    autoNext: false,
  });
  clearQueue();
  clearPlayed();
  ctl.openFeed({ kind: 'rss', url: FEED });
  await waitFor(() => ctl.session().filtered.length === 3, 'the feed to list');
  vi.mocked(toast).mockClear();
  play.mockClear();
});

afterEach(() => {
  ctl.reset();
  lookup.impl = () => Promise.resolve(null);
  lookup.saved.clear();
  setError(null);
});

/** Start an episode and play into it. */
async function listenTo(idx: number, position = 300): Promise<void> {
  ctl.playEpisode(idx, true);
  await waitFor(() => audio.src.includes(`s${idx + 1}.mp3`), 'the episode to load');
  audio.dispatchEvent(new Event('canplay'));
  at = position;
}

/** The stream dies and the watchdog starts loading it again. */
async function reloading(): Promise<void> {
  setError(2);
  audio.dispatchEvent(new Event('error'));
  await settle();
  expect(audio.paused).toBe(true);
  play.mockClear();
}

describe('while the stream is being loaded again', () => {
  it('stays paused when pause is pressed on the lock screen', async () => {
    await listenTo(0);
    await reloading();
    lockScreen.pause?.();
    audio.dispatchEvent(new Event('loadedmetadata'));
    expect(play).not.toHaveBeenCalled();
    expect(mediaSession.playbackState).toBe('paused');
  });

  it('stays stopped when playback is stopped', async () => {
    await listenTo(0);
    await reloading();
    ctl.reset();
    audio.dispatchEvent(new Event('loadedmetadata'));
    expect(play).not.toHaveBeenCalled();
  });

  it('pauses when the button shows it playing', async () => {
    await listenTo(0);
    audio.dispatchEvent(new Event('stalled'));
    window.dispatchEvent(new Event('online')); // reloads without an error event
    await settle();
    expect(audio.paused).toBe(true);
    expect(document.body.classList.contains('is-playing')).toBe(true);
    play.mockClear();

    ctl.togglePlay();
    audio.dispatchEvent(new Event('loadedmetadata'));
    expect(play).not.toHaveBeenCalled();
    expect(document.body.classList.contains('is-playing')).toBe(false);
  });

  it('keeps playing when moving to the next episode', async () => {
    await listenTo(0);
    await reloading();
    ctl.next();
    await waitFor(() => audio.src.includes('s2.mp3'), 'the next episode to load');
    expect(play).toHaveBeenCalled();
  });

  it('comes back at the speed the listener chose', async () => {
    settings.set({ ...settings(), defaultSpeed: 1.5 });
    await listenTo(0);
    await reloading();
    audio.dispatchEvent(new Event('loadedmetadata'));
    expect(audio.playbackRate).toBe(1.5);
    expect(audio.currentTime).toBe(300);
    expect(play).toHaveBeenCalledTimes(1);
  });
});

describe('when the episode could not be loaded', () => {
  /** Every address fails. */
  async function giveUp(): Promise<void> {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      setError(4);
      audio.dispatchEvent(new Event('error'));
      await vi.advanceTimersByTimeAsync(120_000);
    } finally {
      vi.useRealTimers();
    }
    expect(toast).toHaveBeenCalledTimes(1);
    setError(4); // the last reload failed as well
    play.mockClear();
  }

  it('shows paused, and pressing play loads it again where it stopped', async () => {
    await listenTo(0);
    await giveUp();
    expect(audio.paused).toBe(true);
    expect(document.body.classList.contains('is-playing')).toBe(false);

    ctl.togglePlay();
    await settle();
    audio.dispatchEvent(new Event('loadedmetadata'));
    expect(play).toHaveBeenCalledTimes(1);
    expect(audio.paused).toBe(false);
    expect(audio.currentTime).toBe(300);
  });

  it('answers the lock screen the same way', async () => {
    await listenTo(0);
    await giveUp();
    lockScreen.play?.();
    await settle();
    audio.dispatchEvent(new Event('loadedmetadata'));
    expect(audio.paused).toBe(false);
  });

  it('says so at once for audio the browser cannot decode', async () => {
    await listenTo(0);
    setError(3);
    audio.dispatchEvent(new Event('error'));
    expect(toast).toHaveBeenCalledTimes(1);
  });
});

describe('with nothing loaded', () => {
  it('does not leave the previous episode sounding under one that has no playable address', async () => {
    const row = (trackId: number, episodeUrl: string): object => ({
      wrapperType: 'podcastEpisode',
      trackId,
      trackName: `ep ${trackId}`,
      releaseDate: `2024-01-0${trackId}T00:00:00Z`,
      episodeUrl,
      trackTimeMillis: 600_000,
    });
    const show = { wrapperType: 'track', kind: 'podcast', collectionId: 12345, trackCount: 2 };
    const results = [
      { ...show, collectionName: 'Apple' },
      row(1, 'https://cdn.example.com/a1.mp3'),
      row(2, 'http://cdn.example.com/a2.mp3'),
    ];
    feeds.set(ITUNES, () => new Response(JSON.stringify({ resultCount: 3, results })));
    ctl.openFeed({ kind: 'itunes', id: '12345' });
    await waitFor(() => ctl.session().filtered.length === 2, 'the Apple list');
    ctl.playEpisode(0, true);
    await waitFor(() => audio.src.includes('a1.mp3'), 'the first episode to load');
    vi.mocked(toast).mockClear();

    ctl.playEpisode(1, true);
    await settle();

    expect(playing()?.trackId).toBe('2');
    expect(audio.hasAttribute('src')).toBe(false);
    expect(document.body.classList.contains('is-playing')).toBe(false);
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it('gives a headset nothing to restart after a stop', async () => {
    await listenTo(0);
    ctl.reset();
    expect(audio.hasAttribute('src')).toBe(false);
    expect(mediaSession.playbackState).toBe('none');
    expect(mediaSession.metadata).toBeNull();

    play.mockClear();
    lockScreen.play?.();
    await settle();
    expect(play).not.toHaveBeenCalled();
  });
});

describe('an episode that ends while the next one is being looked up', () => {
  it('is the one marked heard, and the new one still plays', async () => {
    await listenTo(0);
    let found!: (url: null) => void;
    lookup.impl = () => new Promise((resolve) => (found = resolve));
    ctl.playEpisode(1, true);
    audio.dispatchEvent(new Event('ended'));

    expect(isPlayed(historyKey('s1', 'rss:' + FEED))).toBe(true);
    expect(isPlayed(historyKey('s2', 'rss:' + FEED))).toBe(false);

    found(null);
    await waitFor(() => audio.src.includes('s2.mp3'), 'the new episode to load');
    expect(playing()?.trackId).toBe('s2');
    expect(userWantsPlayback()).toBe(true);
  });
});

describe('the queue at the end of an episode', () => {
  const QUEUED = 'https://feeds.example.com/queued';
  const fromQueued = { feedId: 'rss:' + QUEUED, trackId: 'q1', title: 'q1', feedName: 'Queued' };
  const s3 = { feedId: 'rss:' + FEED, trackId: 's3', title: 's3', feedName: 'Show' };

  it('gives way to an episode the listener starts while it is looking', async () => {
    let answer!: (res: Response) => void;
    feeds.set(QUEUED, () => new Promise((resolve) => (answer = resolve)));
    await listenTo(0);
    enqueue(fromQueued);
    audio.dispatchEvent(new Event('ended'));
    await waitFor(() => answer !== undefined, 'the queued show to be requested');

    await listenTo(2);
    answer(new Response(feedXml(['q1']), { status: 200 }));
    await settle(100);

    expect(playing()?.trackId).toBe('s3');
    expect(queue().map((q) => q.trackId)).toEqual(['q1']);
  });

  it('passes over an episode it cannot reach and keeps it', async () => {
    feeds.set(QUEUED, () => new Response('', { status: 500 }));
    await listenTo(0);
    enqueue({ ...fromQueued, trackId: 'q9' });
    enqueue(s3);
    audio.dispatchEvent(new Event('ended'));

    await waitFor(() => audio.src.includes('s3.mp3'), 'the reachable episode to load');
    expect(queue().map((q) => q.trackId)).toEqual(['q9']);
    expect(toast).not.toHaveBeenCalled();
  }, 15_000);

  it('drops an episode its show no longer lists', async () => {
    feeds.set(QUEUED, () => new Response(feedXml(['q2']), { status: 200 }));
    await listenTo(0);
    enqueue({ ...fromQueued, trackId: 'gone' });
    audio.dispatchEvent(new Event('ended'));

    await waitFor(() => vi.mocked(toast).mock.calls.length > 0, 'the message');
    expect(queue()).toEqual([]);
  });

  it('leaves out an episode removed while its show was being looked up', async () => {
    let answer!: (res: Response) => void;
    feeds.set(QUEUED, () => new Promise((resolve) => (answer = resolve)));
    await listenTo(0);
    enqueue({ ...fromQueued, trackId: 'q7' });
    enqueue(s3);
    audio.dispatchEvent(new Event('ended'));
    await waitFor(() => answer !== undefined, 'the queued show to be requested');
    removeFromQueue({ feedId: fromQueued.feedId, trackId: 'q7' });
    answer(new Response(feedXml(['q7']), { status: 200 }));

    await waitFor(() => audio.src.includes('s3.mp3'), 'the next one');
    expect(playing()?.trackId).toBe('s3');
  });

  it('moves on from an episode that will not play, and keeps it for later', async () => {
    await listenTo(0);
    enqueue({ ...s3, trackId: 's2', title: 's2' });
    enqueue(s3);
    audio.dispatchEvent(new Event('ended'));
    await waitFor(() => audio.src.includes('s2.mp3'), 'the first of the queue');
    setError(3);
    audio.dispatchEvent(new Event('error'));

    await waitFor(() => audio.src.includes('s3.mp3'), 'the second of the queue');
    expect(queue().map((q) => q.trackId)).toEqual(['s2']);
    expect(toast).not.toHaveBeenCalled();
  });

  it('says so once when nothing in it will play, and loses none of it', async () => {
    await listenTo(0);
    enqueue({ ...s3, trackId: 's2', title: 's2' });
    enqueue(s3);
    audio.dispatchEvent(new Event('ended'));
    for (const id of ['s2', 's3']) {
      await waitFor(() => audio.src.includes(id + '.mp3'), id);
      setError(3);
      audio.dispatchEvent(new Event('error'));
    }

    await waitFor(() => vi.mocked(toast).mock.calls.length > 0, 'the message');
    await settle();
    expect(toast).toHaveBeenCalledTimes(1);
    expect(queue().map((q) => q.trackId)).toEqual(['s2', 's3']);
  });

  it('goes on with the show that was playing when nothing in it will play', async () => {
    settings.set({ ...settings(), autoNext: true });
    feeds.set(QUEUED, () => new Response(feedXml(['q1']), { status: 200 }));
    await listenTo(0);
    enqueue(fromQueued);
    audio.dispatchEvent(new Event('ended'));
    await waitFor(() => audio.src.includes('q1.mp3'), 'the queued episode');
    setError(3);
    audio.dispatchEvent(new Event('error'));

    await waitFor(() => audio.src.includes('s2.mp3'), 'the next episode of the show');
    expect(playing()?.feedId).toBe('rss:' + FEED);
    expect(queue().map((q) => q.trackId)).toEqual(['q1']);
  });

  it('keeps its place when it is the connection that is missing', async () => {
    await listenTo(0);
    enqueue({ ...s3, trackId: 's2', title: 's2' });
    enqueue(s3);
    audio.dispatchEvent(new Event('ended'));
    await waitFor(() => audio.src.includes('s2.mp3'), 'the first of the queue');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    setError(3);
    audio.dispatchEvent(new Event('error'));
    await settle();

    expect(playing()?.trackId).toBe('s2');
    expect(queue().map((q) => q.trackId)).toEqual(['s3']);
    expect(toast).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  });

  it('gives way without a connection only to one that is downloaded', async () => {
    feeds.set(QUEUED, () => new Response(feedXml(['q1']), { status: 200 }));
    await listenTo(0);
    enqueue({ ...s3, trackId: 's2', title: 's2' });
    enqueue(fromQueued);
    enqueue(s3);
    audio.dispatchEvent(new Event('ended'));
    await waitFor(() => audio.src.includes('s2.mp3'), 'the first of the queue');
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    lookup.saved.add('s3');
    setError(3);
    audio.dispatchEvent(new Event('error'));
    await waitFor(() => playing()?.trackId === 's3', 'the downloaded one');

    expect(queue().map((q) => q.trackId)).toEqual(['q1', 's2']);
    expect(toast).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it('moves on when a show answers and then goes quiet', async () => {
    const online = fetch;
    vi.stubGlobal('fetch', (url: string, init: RequestInit) =>
      String(url).includes(encodeURIComponent(QUEUED))
        ? Promise.resolve(
            new Response(
              new ReadableStream({
                start: (c) =>
                  init.signal?.addEventListener('abort', () =>
                    c.error(new DOMException('aborted', 'AbortError')),
                  ),
              }),
            ),
          )
        : online(url, init),
    );
    await listenTo(0);
    enqueue({ ...fromQueued, trackId: 'q5' });
    enqueue(s3);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    audio.dispatchEvent(new Event('ended'));
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setImmediate(r));
      await vi.advanceTimersByTimeAsync(1000);
    }
    vi.useRealTimers();
    await waitFor(() => audio.src.includes('s3.mp3'), 'the reachable episode');
    expect(queue().map((q) => q.trackId)).toEqual(['q5']);
  });
});

describe('a stored copy the browser cannot play', () => {
  it('gives way to the stream, at the same place', async () => {
    lookup.impl = (id) => Promise.resolve(id === 's1' ? 'blob:http://localhost/broken' : null);
    ctl.playEpisode(0, true);
    await waitFor(() => audio.src.startsWith('blob:'), 'the stored copy');
    audio.dispatchEvent(new Event('canplay'));
    at = 200;
    setError(3);
    audio.dispatchEvent(new Event('error'));

    await waitFor(() => audio.src.includes('s1.mp3'), 'the stream');
    audio.dispatchEvent(new Event('canplay'));
    expect(audio.currentTime).toBe(200);
    expect(toast).not.toHaveBeenCalled();
  });
});

describe('a failure while another show is on screen', () => {
  it('is not written on that show', async () => {
    const other = 'https://feeds.example.com/elsewhere';
    feeds.set(other, () => new Response(feedXml(['o1'])));
    await listenTo(0);
    ctl.openFeed({ kind: 'rss', url: other });
    await waitFor(() => ctl.session().filtered.length === 1, 'the other show');
    setError(3);
    audio.dispatchEvent(new Event('error'));

    expect(toast).toHaveBeenCalledWith(t('audio_err'), 'error');
    expect(ctl.session().status.kind).toBe('ok');
  });
});

describe('the archive giving a playing episode a new id', () => {
  it('keeps following it, so its position is saved where the show now looks', async () => {
    const other = 'https://feeds.example.com/other';
    feeds.set(other, () => new Response(feedXml(['o1'])));
    await listenTo(0);
    const source = audio.src;
    ctl.openFeed({ kind: 'rss', url: other });
    await waitFor(() => ctl.session().filtered.length === 1, 'the other show');

    const renamed = feedXml(['s2', 's1', 's3']).replace('<guid>s1</guid>', '<guid>new</guid>');
    feeds.set(FEED, () => new Response(renamed));
    ctl.openFeed({ kind: 'rss', url: FEED });
    await waitFor(() => ctl.session().episodes[1]?.trackId === 'new', 'the refreshed list');

    expect(playing()).toMatchObject({ trackId: 'new', index: 1 });
    expect(audio.src).toBe(source);
    at = 320;
    audio.dispatchEvent(new Event('seeked'));
    expect(getProgress(historyKey('new', 'rss:' + FEED))).toBe(320);
  });
});

describe('a download with no connection', () => {
  it('says so, and does not send the listener to a new tab', async () => {
    const opened = vi.spyOn(window, 'open').mockReturnValue(null);
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));

    await ctl.downloadToggle(ctl.session().filtered[0] as Episode);

    expect(opened).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith(t('dl_network'), 'error');
    opened.mockRestore();
    onLine.mockRestore();
  });
});
