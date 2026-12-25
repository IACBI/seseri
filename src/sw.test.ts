/**
 * The service worker's cache handling, run against a small in-memory Cache API.
 *
 * `iacbi.github.io` serves several unrelated apps and the Cache API is shared by
 * the whole origin, so what the worker leaves alone matters as much as what it
 * stores. Its own fresh precache is the other half: `activate` once deleted it
 * straight after `install` had filled it, and no smoke noticed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ORIGIN = 'https://iacbi.github.io';
const BASE = ORIGIN + '/seseri/';

interface Entry {
  body: string;
  /** Stored with a `Vary` the lookup would not satisfy. */
  varies?: boolean;
}
interface MatchOptions {
  ignoreSearch?: boolean;
  ignoreVary?: boolean;
}

const strip = (u: string): string => u.split('?')[0] ?? u;
const urlOf = (r: unknown): string =>
  new URL(typeof r === 'string' ? r : (r as { url: string }).url, BASE).href;

/** Insertion-ordered, as the specification requires of `caches.keys()`. */
let stores: Map<string, Map<string, Entry>>;
let requested: Array<{ url: string; cache: string | undefined }>;
let precacheVaries: boolean;
/** A file the host does not have, as when a deploy is caught half way. */
let missing: string | null;

function lookup(c: Map<string, Entry>, r: unknown, o: MatchOptions = {}): Entry | undefined {
  const want = o.ignoreSearch ? strip(urlOf(r)) : urlOf(r);
  for (const [url, e] of c) {
    if ((o.ignoreSearch ? strip(url) : url) !== want) continue;
    if (e.varies && !o.ignoreVary) continue;
    return e;
  }
  return undefined;
}

function fakeCaches() {
  return {
    keys: async () => [...stores.keys()],
    has: async (k: string) => stores.has(k),
    delete: async (k: string) => stores.delete(k),
    open: async (name: string) => {
      let c = stores.get(name);
      if (!c) stores.set(name, (c = new Map()));
      const cache = c;
      return {
        addAll: async (rs: unknown[]) => {
          if (rs.some((r) => urlOf(r) === missing)) throw new TypeError('Request failed');
          for (const r of rs) {
            requested.push({ url: urlOf(r), cache: (r as { cache?: string }).cache });
            cache.set(urlOf(r), { body: 'precached', ...(precacheVaries ? { varies: true } : {}) });
          }
        },
        put: async (r: unknown, res: Entry) => void cache.set(urlOf(r), res),
        match: async (r: unknown, o?: MatchOptions) => lookup(cache, r, o),
      };
    },
    match: async (r: unknown, o?: MatchOptions) => {
      for (const c of stores.values()) {
        const hit = lookup(c, r, o);
        if (hit) return hit;
      }
      return undefined;
    },
  };
}

type Handler = (event: unknown) => void;

/** Load a build of the worker and hand back its lifecycle. */
async function worker(assets: string[], revision = 'r1') {
  const handlers = new Map<string, Handler>();
  vi.stubGlobal('self', {
    __WB_MANIFEST: [
      { url: 'index.html', revision },
      ...assets.map((url) => ({ url, revision: null })),
    ],
    location: new URL(BASE + 'sw.js'),
    addEventListener: (type: string, fn: Handler) => handlers.set(type, fn),
    skipWaiting: async () => undefined,
    clients: { claim: async () => undefined },
  });
  vi.resetModules();
  // @ts-expect-error -- a classic worker script exports nothing
  await import('./sw');

  const lifecycle = async (type: string): Promise<void> => {
    let work: Promise<unknown> = Promise.resolve();
    handlers.get(type)?.({ waitUntil: (p: Promise<unknown>) => (work = p) });
    await work;
  };
  return {
    async deploy() {
      await lifecycle('install');
      await lifecycle('activate');
    },
    /** What the page receives; rejects the way a failed load does. */
    async get(path: string, mode = 'no-cors'): Promise<{ body?: string; status?: number }> {
      let answer: Promise<unknown> | undefined;
      handlers.get('fetch')?.({
        request: { method: 'GET', mode, url: BASE + path },
        respondWith: (p: Promise<unknown>) => (answer = p),
        waitUntil: () => undefined,
      });
      return (await answer) as { body?: string; status?: number };
    },
  };
}

const shells = (): string[] => [...stores.keys()].filter((k) => k.startsWith('seseri-shell-'));

beforeEach(() => {
  stores = new Map();
  requested = [];
  precacheVaries = false;
  missing = null;
  vi.stubGlobal('caches', fakeCaches());
  vi.stubGlobal(
    'Request',
    class {
      url: string;
      cache: string | undefined;
      constructor(url: string, init?: { cache?: string }) {
        this.url = new URL(url, BASE).href;
        this.cache = init?.cache;
      }
    },
  );
  // Offline by default: whatever is served has to come from a cache.
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('activation', () => {
  it('keeps the shell it has just precached', async () => {
    const sw = await worker(['assets/index-AAAAAAAA.js']);
    await sw.deploy();

    expect(shells()).toHaveLength(1);
    expect((await sw.get('', 'navigate')).body).toBe('precached');
    expect((await sw.get('assets/index-AAAAAAAA.js')).body).toBe('precached');
  });

  it('leaves the caches of other apps on the origin alone', async () => {
    stores.set('memory-palace-abc', new Map([[ORIGIN + '/memory-palace/', { body: 'theirs' }]]));
    stores.set('flutter-app-cache', new Map());
    await (await worker([])).deploy();

    expect(stores.has('memory-palace-abc')).toBe(true);
    expect(stores.has('flutter-app-cache')).toBe(true);
  });

  it('keeps downloads and drops the pre-manifest shell cache', async () => {
    stores.set('seseri-v4', new Map());
    stores.set('seseri-audio', new Map());
    await (await worker([])).deploy();

    expect(stores.has('seseri-audio')).toBe(true);
    expect(stores.has('seseri-v4')).toBe(false);
  });
});

describe('an update', () => {
  it('serves a page still open on the previous build its own hashed files', async () => {
    await (await worker(['assets/index-AAAAAAAA.js', 'assets/ja-AAAAAAAA.js'])).deploy();
    const next = await worker(['assets/index-BBBBBBBB.js', 'assets/ja-BBBBBBBB.js'], 'r2');
    await next.deploy();

    expect((await next.get('assets/ja-AAAAAAAA.js')).body).toBe('precached');
  });

  it('opens the new page offline, not the previous one it kept', async () => {
    await (await worker(['assets/index-AAAAAAAA.js'])).deploy();
    for (const [url, e] of stores.get(shells()[0] ?? '') ?? []) {
      stores.get(shells()[0] ?? '')?.set(url, { ...e, body: 'old' });
    }
    const next = await worker(['assets/index-BBBBBBBB.js'], 'r2');
    await next.deploy();

    expect((await next.get('', 'navigate')).body).toBe('precached');
    expect((await next.get('?rss=x', 'navigate')).body).toBe('precached');
    expect((await next.get('index.html')).body).toBe('precached');
  });

  it('keeps one previous build, not every one there ever was', async () => {
    await (await worker(['assets/index-AAAAAAAA.js'], 'r1')).deploy();
    await (await worker(['assets/index-BBBBBBBB.js'], 'r2')).deploy();
    const [, second] = shells();
    await (await worker(['assets/index-CCCCCCCC.js'], 'r3')).deploy();

    expect(shells()).toHaveLength(2);
    expect(shells()[0]).toBe(second);
  });
});

describe('precaching', () => {
  it('reads files whose name does not change past the HTTP cache', async () => {
    await (await worker(['assets/index-AAAAAAAA.js'])).deploy();
    const mode = (path: string): string | undefined =>
      requested.find((r) => r.url === BASE + path)?.cache;

    expect(mode('')).toBe('reload');
    expect(mode('index.html')).toBe('reload');
    // Hashed files cannot be stale, and the page has usually just fetched them.
    expect(mode('assets/index-AAAAAAAA.js')).not.toBe('reload');
  });

  it('finds a stored file whatever Vary header the host put on it', async () => {
    precacheVaries = true;
    const sw = await worker(['assets/index-AAAAAAAA.js']);
    await sw.deploy();

    expect((await sw.get('assets/index-AAAAAAAA.js')).body).toBe('precached');
    expect((await sw.get('', 'navigate')).body).toBe('precached');
  });

  it('takes unchanged hashed files from the previous build instead of the network', async () => {
    const font = 'assets/inter-AAAAAAAA.woff2';
    await (await worker([font, 'assets/index-AAAAAAAA.js'])).deploy();
    requested = [];
    await (await worker([font, 'assets/index-BBBBBBBB.js'], 'r2')).deploy();

    expect(requested.map((r) => r.url).sort()).toEqual(
      [BASE, BASE + 'assets/index-BBBBBBBB.js', BASE + 'index.html'].sort(),
    );
    expect(stores.get(shells()[1] ?? '')?.has(BASE + font)).toBe(true);
  });

  it('takes nothing from a cache that is not its own', async () => {
    const file = 'assets/index-AAAAAAAA.js';
    stores.set('another-app-v1', new Map([[BASE + file, { body: 'theirs' }]]));
    const sw = await worker([file]);
    await sw.deploy();

    expect((await sw.get(file)).body).toBe('precached');
  });

  it('fails as a whole, and leaves nothing a later release could mistake for a build', async () => {
    const font = 'assets/inter-AAAAAAAA.woff2';
    await (await worker([font], 'r1')).deploy();
    const good = shells();

    missing = BASE + 'assets/index-BBBBBBBB.js';
    await expect(
      (await worker([font, 'assets/index-BBBBBBBB.js'], 'r2')).deploy(),
    ).rejects.toThrow();
    expect(shells()).toEqual(good);
  });

  it('keeps a shell already in use when installing the same build again fails', async () => {
    await (await worker(['assets/index-AAAAAAAA.js'])).deploy();
    missing = BASE + 'index.html';
    const again = await worker(['assets/index-AAAAAAAA.js']);
    await expect(again.deploy()).rejects.toThrow();

    expect((await again.get('', 'navigate')).body).toBe('precached');
  });
});
