import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Episode } from '../feeds/types';

// In-memory download-record store standing in for the idb layer.
const store = vi.hoisted(() => new Map<string, unknown>());

vi.mock('../storage/db', () => ({
  getDownload: vi.fn(async (id: string) => store.get(id)),
  putDownload: vi.fn(async (rec: { id: string }) => {
    store.set(rec.id, rec);
  }),
  deleteDownload: vi.fn(async (id: string) => {
    store.delete(id);
  }),
  listDownloads: vi.fn(async () => [...store.values()]),
}));

// Never hit the network for YT resolution — offline tests supply direct URLs.

import {
  STALL_MS,
  discardPrefetched,
  downloadOffline,
  downloadsRevision,
  isDownloaded,
  mayBeAudio,
  offlineAudioBlob,
  offlineAudioUrl,
  remapDownload,
  removeDownload,
} from './offline';

// Mixing jsdom's Blob with Node's (undici) Response throws TypeError on some
// Node versions, so the whole fetch surface is duck-typed here: a FakeResponse
// stands in for the global Response, fetch returns a plain object, and the
// Map-backed cache stores whatever put() receives.
const FAKE_BLOB = { size: 11, kind: 'fake-audio-blob' };

class FakeResponse {
  ok: boolean;
  status: number;
  headers: { get(k: string): string | null };
  /** Not `body`: on a real Response that is the stream, and the code reads it. */
  private payload: unknown;
  constructor(body?: unknown, init?: { status?: number; headers?: Record<string, string> }) {
    this.payload = body ?? FAKE_BLOB;
    this.status = init?.status ?? 200;
    this.ok = this.status >= 200 && this.status < 300;
    const h = init?.headers ?? {};
    this.headers = { get: (k: string) => h[k.toLowerCase()] ?? h[k] ?? null };
  }
  blob = async (): Promise<unknown> => this.payload;
}

type CacheEntry = Map<string, FakeResponse>;
const cachesStore = new Map<string, CacheEntry>();

function installCaches(): void {
  const cacheFor = (name: string): CacheEntry => {
    let c = cachesStore.get(name);
    if (!c) cachesStore.set(name, (c = new Map()));
    return c;
  };
  const fakeCaches = {
    open: vi.fn(async (name: string) => {
      const c = cacheFor(name);
      return {
        put: vi.fn(async (key: string, res: FakeResponse) => {
          c.set(key, res);
        }),
        match: vi.fn(async (key: string) => c.get(key)),
        delete: vi.fn(async (key: string) => c.delete(key)),
      };
    }),
    delete: vi.fn(async (name: string) => cachesStore.delete(name)),
  };
  vi.stubGlobal('caches', fakeCaches);
}

function makeEpisode(trackId: unknown, url = 'https://cdn.example.com/a.mp3'): Episode {
  return {
    trackId: trackId as string,
    trackName: 'Ep',
    releaseDate: '',
    episodeUrl: url,
    trackTimeMillis: 0,
  };
}

beforeEach(() => {
  store.clear();
  cachesStore.clear();
  installCaches();
  // offline.ts wraps the fetched blob in `new Response(...)` — point the
  // global at the fake so no real undici/jsdom classes ever mix.
  vi.stubGlobal('Response', FakeResponse as unknown as typeof Response);
  vi.stubGlobal('fetch', vi.fn(async () => new FakeResponse() as unknown as Response));
  // jsdom does not implement object URLs.
  URL.createObjectURL = vi.fn(() => 'blob:mock-url');
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('downloadOffline', () => {
  it('caches the audio and records the download under String(trackId)', async () => {
    const ep = makeEpisode(12345);
    const outcome = await downloadOffline(ep, 'feed-1');

    expect(outcome).toBe('ok');
    // Record keyed by the stringified trackId.
    expect(store.has('12345')).toBe(true);
    expect(await isDownloaded('12345')).toBe(true);
  });

  it('returns "no-url" when the episode has no usable audio url', async () => {
    const ep = makeEpisode(1, 'http://insecure.example.com/x.mp3'); // httpsOnly strips it
    expect(await downloadOffline(ep, 'feed-1')).toBe('no-url');
    expect(store.size).toBe(0);
  });

  it('returns "failed" when the fetch responds non-ok', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 404 })));
    expect(await downloadOffline(makeEpisode(2), 'feed-1')).toBe('failed');
    expect(store.size).toBe(0);
  });

  it('refuses a web page that answered 200 in place of the episode', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new FakeResponse('<html>Sign in</html>', {
            headers: { 'content-type': 'text/html; charset=utf-8' },
          }) as unknown as Response,
      ),
    );
    expect(await downloadOffline(makeEpisode(4), 'feed-1')).toBe('failed');
    expect(store.size).toBe(0);
    expect(cachesStore.get('seseri-audio')?.size ?? 0).toBe(0);
  });

  it('keeps audio that a host labels loosely', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new FakeResponse(undefined, {
            headers: { 'content-type': 'binary/octet-stream' },
          }) as unknown as Response,
      ),
    );
    expect(await downloadOffline(makeEpisode(5), 'feed-1')).toBe('ok');
  });

  it('returns "cors-blocked" on a TypeError (CDN without CORS headers)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    expect(await downloadOffline(makeEpisode(3), 'feed-1')).toBe('cors-blocked');
  });
});

/** What a podcast CDN's response looks like from here: a stream and a few headers. */
function streaming(
  chunks: number[],
  { headers = {}, dropsAfter = false }: { headers?: Record<string, string>; dropsAfter?: boolean } = {},
): Response {
  let i = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(c) {
      const n = chunks[i++];
      if (n !== undefined) c.enqueue(new Uint8Array(n));
      else if (dropsAfter) c.error(new TypeError('network error'));
      else c.close();
    },
  });
  return {
    ok: true,
    status: 200,
    body,
    headers: { get: (k: string) => headers[k] ?? null },
  } as unknown as Response;
}

describe('downloading an episode prefetch already stored', () => {
  it('keeps that copy instead of fetching it again', async () => {
    await downloadOffline(makeEpisode('p1'), 'feed-1', { ephemeral: true });
    expect(store.get('p1')).toMatchObject({ ephemeral: true });

    expect(await downloadOffline(makeEpisode('p1'), 'feed-1')).toBe('ok');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(store.get('p1')).toMatchObject({ ephemeral: false });
  });

  it('fetches when the copy is gone, or is another feed\'s', async () => {
    await downloadOffline(makeEpisode('p2'), 'feed-1', { ephemeral: true });
    cachesStore.clear();
    await downloadOffline(makeEpisode('p2'), 'feed-1');
    expect(fetch).toHaveBeenCalledTimes(2);

    await downloadOffline(makeEpisode('p3'), 'feed-1', { ephemeral: true });
    await downloadOffline(makeEpisode('p3'), 'feed-2');
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('keeps a copy stored before its feed was known, and files it under the feed', async () => {
    await downloadOffline(makeEpisode('p4'), '', { ephemeral: true });
    expect(await downloadOffline(makeEpisode('p4'), 'feed-1')).toBe('ok');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(store.get('p4')).toMatchObject({ ephemeral: false, feedId: 'feed-1' });
  });
});

describe('downloadOffline over a real stream', () => {
  /** Reads the body like the real Cache API, which is where a transfer fails. */
  function drainingCaches(reject?: Error): void {
    vi.stubGlobal('caches', {
      open: async () => ({
        put: async (_key: string, res: { blob: () => Promise<unknown> }) => {
          const reader = ((await res.blob()) as ReadableStream<Uint8Array>).getReader();
          while (!(await reader.read()).done);
          if (reject) throw reject;
        },
        match: async () => undefined,
        delete: async () => true,
      }),
    });
  }

  it('records the bytes that arrived when the host declares no length', async () => {
    drainingCaches();
    vi.stubGlobal('fetch', async () => streaming([3000, 2000]));
    expect(await downloadOffline(makeEpisode('n1'), 'feed-1')).toBe('ok');
    expect(store.get('n1')).toMatchObject({ bytes: 5000 });
  });

  it('blames the connection, not CORS, for a transfer that drops part-way', async () => {
    drainingCaches();
    vi.stubGlobal('fetch', async () => streaming([10], { dropsAfter: true }));
    expect(await downloadOffline(makeEpisode('n2'), 'feed-1')).toBe('network');
    expect(store.size).toBe(0);
  });

  it('blames the connection when the device is offline', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch');
    });
    vi.stubGlobal('navigator', { onLine: false });
    expect(await downloadOffline(makeEpisode('n3'), 'feed-1')).toBe('network');
  });

  it('says the device is full when storing runs out of quota', async () => {
    drainingCaches(new DOMException('full', 'QuotaExceededError'));
    vi.stubGlobal('fetch', async () => streaming([10]));
    expect(await downloadOffline(makeEpisode('n4'), 'feed-1')).toBe('no-space');
  });
});

describe('cacheKey / trackId round-trip', () => {
  it('stores under String(trackId) and reads back by the same episodeId', async () => {
    // trackId is a number here — the store must coerce it so the read key matches.
    const ep = makeEpisode(98765);
    await downloadOffline(ep, 'feed-1');

    const url = await offlineAudioUrl('98765', 'feed-1');
    expect(url).toBe('blob:mock-url');
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
  });

  it('returns null for an episodeId that was never downloaded', async () => {
    expect(await offlineAudioUrl('nope', 'feed-1')).toBeNull();
  });

  it('returns null when the record exists but the cache entry is missing', async () => {
    // Record present, but wipe the cache bucket to simulate an evicted body.
    await downloadOffline(makeEpisode(55), 'feed-1');
    cachesStore.clear();
    expect(await offlineAudioUrl('55', 'feed-1')).toBeNull();
  });
});

describe('two feeds with the same episode id', () => {
  /**
   * A `<guid>` is whatever the publisher wrote, so any feed can use another
   * show's. The stored copy must only ever answer for the feed it came from, or
   * one show's episode plays under another show's name.
   */
  it('does not serve one feed the audio saved from another', async () => {
    await downloadOffline(makeEpisode('shared-guid'), 'rss:https://evil.example/feed');

    expect(await offlineAudioUrl('shared-guid', 'rss:https://good.example/feed')).toBeNull();
    expect(await isDownloaded('shared-guid', 'rss:https://good.example/feed')).toBe(false);
    expect(await offlineAudioUrl('shared-guid', 'rss:https://evil.example/feed')).toBe(
      'blob:mock-url',
    );
  });

  it('says that something is stored under the id when no feed is named', async () => {
    await downloadOffline(makeEpisode('shared-guid'), 'rss:https://evil.example/feed');
    expect(await isDownloaded('shared-guid')).toBe(true);
  });

  it('still finds a copy whose record never named its feed', async () => {
    await downloadOffline(makeEpisode('e1'), '');
    expect(await offlineAudioUrl('e1', 'rss:https://good.example/feed')).toBe('blob:mock-url');
  });
});

describe('removeDownload', () => {
  it('drops both the cache entry and the download record', async () => {
    await downloadOffline(makeEpisode(77), 'feed-1');
    expect(await isDownloaded('77')).toBe(true);

    await removeDownload('77');

    expect(await isDownloaded('77')).toBe(false);
    expect(await offlineAudioUrl('77', 'feed-1')).toBeNull();
  });
});

describe('remapDownload', () => {
  /**
   * The Apple→RSS archive switch changes an episode's id, and a download is
   * keyed on it twice: the Cache API entry with the audio, and the IndexedDB
   * record that puts it in the Downloads list. Miss either and the listener's
   * saved episode is invisible — and unreclaimable, since eviction only ever
   * touches copies the app made for itself.
   */
  it('moves the record and the audio together', async () => {
    await downloadOffline(makeEpisode(1001), 'feed-1');
    expect(await isDownloaded('1001')).toBe(true);

    expect(await remapDownload('1001', 'guid-a')).toBe(true);

    expect(await isDownloaded('guid-a')).toBe(true);
    expect(await isDownloaded('1001')).toBe(false);
    // The bytes came with it.
    expect(await offlineAudioUrl('guid-a', 'feed-1')).toBe('blob:mock-url');
    expect(await offlineAudioUrl('1001', 'feed-1')).toBeNull();
  });

  it('keeps everything else about the record', async () => {
    await downloadOffline(makeEpisode(1001), 'feed-1');
    const before = [...store.values()][0] as Record<string, unknown>;
    await remapDownload('1001', 'guid-a');
    const after = [...store.values()][0] as Record<string, unknown>;

    expect(after).toEqual({
      ...before,
      id: 'guid-a',
      episode: { ...(before.episode as Episode), trackId: 'guid-a' },
    });
  });

  it('does nothing for an episode that was never downloaded', async () => {
    expect(await remapDownload('nope', 'guid-a')).toBe(false);
    expect(await isDownloaded('guid-a')).toBe(false);
  });

  it('is a no-op when the destination already exists', async () => {
    await downloadOffline(makeEpisode(1001), 'feed-1');
    await downloadOffline(makeEpisode('guid-a'), 'feed-1');

    expect(await remapDownload('1001', 'guid-a')).toBe(false);
    // Neither copy was destroyed.
    expect(await isDownloaded('1001')).toBe(true);
    expect(await isDownloaded('guid-a')).toBe(true);
  });

  it('refuses an empty or unchanged id rather than corrupting the store', async () => {
    await downloadOffline(makeEpisode(1001), 'feed-1');
    expect(await remapDownload('1001', '1001')).toBe(false);
    expect(await remapDownload('1001', '')).toBe(false);
    expect(await remapDownload('', 'guid-a')).toBe(false);
    expect(await isDownloaded('1001')).toBe(true);
  });

  it('still moves the record when the audio is already gone', async () => {
    // An evicted body must not leave the record stranded under the old id,
    // where nothing would ever clean it up.
    await downloadOffline(makeEpisode(1001), 'feed-1');
    cachesStore.clear();

    expect(await remapDownload('1001', 'guid-a')).toBe(true);
    expect(await isDownloaded('guid-a')).toBe(true);
    expect(await isDownloaded('1001')).toBe(false);
  });
});

describe('mayBeAudio', () => {
  it.each([
    ['audio/mpeg', true],
    ['audio/x-m4a', true],
    ['video/mp4', true],
    ['application/octet-stream', true],
    ['binary/octet-stream', true],
    ['application/ogg', true],
    [null, true],
    ['', true],
    ['text/html; charset=utf-8', false],
    ['text/plain', false],
    ['application/json', false],
    ['application/xml', false],
    ['application/rss+xml', false],
    ['application/problem+json', false],
    ['Application/XHTML+XML', false],
  ])('%s → %s', (type, expected) => {
    expect(mayBeAudio(type)).toBe(expected);
  });
});

describe('two shows that use the same episode id', () => {
  const A = makeEpisode('ep-1', 'https://a.example.com/1.mp3');
  const B = makeEpisode('ep-1', 'https://b.example.com/1.mp3');

  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => new FakeResponse(url) as unknown as Response),
    );
    // The body is not a stream here, so what is stored is the response itself.
    vi.stubGlobal(
      'Response',
      class extends FakeResponse {
        constructor(_body?: unknown, init?: { headers?: Record<string, string> }) {
          super(vi.mocked(fetch).mock.calls.at(-1)?.[0], init);
        }
      } as unknown as typeof Response,
    );
  });

  it('keep a copy each', async () => {
    expect(await downloadOffline(A, 'feed-a')).toBe('ok');
    expect(await downloadOffline(B, 'feed-b')).toBe('ok');

    expect(store.size).toBe(2);
    expect(await offlineAudioBlob('ep-1', 'feed-a')).toBe('https://a.example.com/1.mp3');
    expect(await offlineAudioBlob('ep-1', 'feed-b')).toBe('https://b.example.com/1.mp3');
    expect(await offlineAudioBlob('ep-1', 'feed-c')).toBeNull();
  });

  it('keep a copy each when both are saved at once', async () => {
    await Promise.all([downloadOffline(A, 'feed-a'), downloadOffline(B, 'feed-b')]);

    expect(store.size).toBe(2);
    expect(await isDownloaded('ep-1', 'feed-a')).toBe(true);
    expect(await isDownloaded('ep-1', 'feed-b')).toBe(true);
  });

  it('lose only the copy that is deleted', async () => {
    await downloadOffline(A, 'feed-a');
    await downloadOffline(B, 'feed-b');

    await removeDownload('ep-1', 'feed-a');
    expect(await isDownloaded('ep-1', 'feed-a')).toBe(false);
    expect(await offlineAudioBlob('ep-1', 'feed-b')).toBe('https://b.example.com/1.mp3');

    await removeDownload('ep-1', 'feed-c');
    expect(await isDownloaded('ep-1', 'feed-b')).toBe(true);
  });

  it('move only their own copy when one of them renames its episodes', async () => {
    await downloadOffline(A, 'feed-a');
    await downloadOffline(B, 'feed-b');

    expect(await remapDownload('ep-1', 'new', 'feed-b')).toBe(true);
    expect(await offlineAudioBlob('new', 'feed-b')).toBe('https://b.example.com/1.mp3');
    expect(await isDownloaded('ep-1', 'feed-b')).toBe(false);
    expect(await offlineAudioBlob('ep-1', 'feed-a')).toBe('https://a.example.com/1.mp3');
  });
});

describe('a download racing something else', () => {
  const from = (host: string): Episode => makeEpisode('ep-1', `https://${host}.example.com/1.mp3`);
  /** Stores the address as the audio, so a copy says whose it is. */
  function audioIsItsAddress(): void {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => new FakeResponse(url) as unknown as Response),
    );
    vi.stubGlobal(
      'Response',
      class extends FakeResponse {
        constructor(_body?: unknown, init?: { headers?: Record<string, string> }) {
          super(vi.mocked(fetch).mock.calls.at(-1)?.[0], init);
        }
      } as unknown as typeof Response,
    );
  }

  /** One lock per name, first come first served, as browsers have and older Nodes do not. */
  function installLocks(): void {
    const last = new Map<string, Promise<unknown>>();
    const request = (
      name: string,
      { signal }: { signal?: AbortSignal },
      run: () => Promise<unknown>,
    ): Promise<unknown> => {
      const before = last.get(name) ?? Promise.resolve();
      const granted = new Promise<void>((resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new DOMException('', 'AbortError')));
        void before.then(() => resolve());
      });
      const done = granted.then(run);
      last.set(name, Promise.allSettled([before, done]));
      return done;
    };
    vi.stubGlobal('navigator', { locks: { request } });
  }
  beforeEach(installLocks);

  it('can be called off while another tab is still fetching the same one', async () => {
    vi.resetModules();
    const otherTab = await import('./offline');
    let answer: (res: Response) => void = () => undefined;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((r) => (answer = r))));
    const theirs = otherTab.downloadOffline(from('a'), 'feed-a');
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    const stop = new AbortController();
    const ours = downloadOffline(from('a'), 'feed-a', { signal: stop.signal });
    await new Promise((r) => setTimeout(r, 5));
    stop.abort();
    expect(await ours).toBe('aborted');

    answer(new FakeResponse() as unknown as Response);
    expect(await theirs).toBe('ok');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('fails like any other where the browser refuses the lock', async () => {
    const request = (): Promise<never> => Promise.reject(new DOMException('', 'SecurityError'));
    vi.stubGlobal('navigator', { locks: { request } });
    expect(await downloadOffline(from('a'), 'feed-a')).toBe('failed');
  });

  it('does not take the key another tab is writing for another show', async () => {
    audioIsItsAddress();
    vi.resetModules();
    const otherTab = await import('./offline');
    await Promise.all([
      downloadOffline(from('a'), 'feed-a'),
      otherTab.downloadOffline(from('b'), 'feed-b'),
    ]);

    expect(store.size).toBe(2);
    expect(await offlineAudioBlob('ep-1', 'feed-a')).toBe('https://a.example.com/1.mp3');
    expect(await offlineAudioBlob('ep-1', 'feed-b')).toBe('https://b.example.com/1.mp3');
  });

  it('is fetched once when two tabs ask for the same one', async () => {
    vi.resetModules();
    const otherTab = await import('./offline');
    const outcomes = await Promise.all([
      downloadOffline(from('a'), 'feed-a'),
      otherTab.downloadOffline(from('a'), 'feed-a'),
    ]);
    expect(outcomes).toEqual(['ok', 'ok']);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('stops when it is called off at any point before the request', async () => {
    const { getDownload } = await import('../storage/db');
    const ask = vi.mocked(getDownload);
    const plain = ask.getMockImplementation();
    await downloadOffline(makeEpisode('counted'), 'feed-1');
    const lookups = ask.mock.calls.length;
    vi.mocked(fetch).mockClear();

    for (let n = 1; n <= lookups; n++) {
      const stop = new AbortController();
      let asked = 0;
      ask.mockImplementation(async (id: string) => {
        if (++asked === n) stop.abort();
        return store.get(id) as never;
      });
      expect(await downloadOffline(makeEpisode('e' + n), 'feed-1', { signal: stop.signal })).toBe(
        'aborted',
      );
    }
    if (plain) ask.mockImplementation(plain);
    expect(fetch).not.toHaveBeenCalled();
    expect([...store.keys()]).toEqual(['counted']);
  });

  it('does not land on an id that spells another copy’s key', async () => {
    audioIsItsAddress();
    await downloadOffline(makeEpisode('feed-b\nep-1', 'https://c.example.com/1.mp3'), 'feed-c');
    await downloadOffline(from('a'), 'feed-a');
    await downloadOffline(from('b'), 'feed-b');

    expect(await offlineAudioBlob('feed-b\nep-1', 'feed-c')).toBe('https://c.example.com/1.mp3');
    expect(await offlineAudioBlob('ep-1', 'feed-b')).toBe('https://b.example.com/1.mp3');
  });
});

describe('a copy that is already here', () => {
  it('is not fetched again, nor lost to a transfer that is called off', async () => {
    await downloadOffline(makeEpisode('kept'), 'feed-1');
    const stop = new AbortController();
    const again = downloadOffline(makeEpisode('kept'), 'feed-1', { signal: stop.signal });
    stop.abort();

    expect(await again).toBe('ok');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await offlineAudioUrl('kept', 'feed-1')).toBe('blob:mock-url');
  });

  it('is fetched again when its audio has been evicted', async () => {
    await downloadOffline(makeEpisode('kept'), 'feed-1');
    cachesStore.clear();
    expect(await downloadOffline(makeEpisode('kept'), 'feed-1')).toBe('ok');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('keeps the episode as it was listed, for when the feed drops it', async () => {
    const ep = makeEpisode('kept');
    await downloadOffline(ep, 'feed-1');
    expect(store.get('kept')).toMatchObject({ episode: ep });
  });

  it('is announced when it comes and when it goes', async () => {
    const before = downloadsRevision();
    await downloadOffline(makeEpisode('kept'), 'feed-1');
    const saved = downloadsRevision();
    expect(saved).toBeGreaterThan(before);
    await removeDownload('kept', 'feed-1');
    expect(downloadsRevision()).toBeGreaterThan(saved);
  });

  it('is discarded as unplayable only when the app made it', async () => {
    await downloadOffline(makeEpisode('mine'), 'feed-1');
    await downloadOffline(makeEpisode('apps'), 'feed-1', { ephemeral: true });
    await discardPrefetched('mine', 'feed-1');
    await discardPrefetched('apps', 'feed-1');
    expect([...store.keys()]).toEqual(['mine']);
  });
});

it('gives up on a transfer that goes quiet', async () => {
  vi.useFakeTimers();
  try {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError')),
            );
          }),
      ),
    );
    const outcome = downloadOffline(makeEpisode('quiet'), 'feed-1');
    await vi.advanceTimersByTimeAsync(STALL_MS);
    expect(await outcome).toBe('network');
    expect(store.size).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
