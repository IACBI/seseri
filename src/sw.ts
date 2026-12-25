/// <reference lib="webworker" />
/**
 * Service worker — ported from legacy sw.js, precache list now injected by
 * vite-plugin-pwa (injectManifest) instead of a hand-maintained array.
 * Strategy preserved: network-first navigations, cache-first static assets.
 */
const sw = self as unknown as ServiceWorkerGlobalScope;

// Literal `self.__WB_MANIFEST` is required: workbox injects the precache list here.
const precacheEntries = (
  self as unknown as { __WB_MANIFEST: Array<{ url: string; revision: string | null }> }
).__WB_MANIFEST;

/**
 * Cache name is derived from the injected precache manifest, so every build
 * that changes an asset gets a fresh bucket and `activate` can delete the old
 * one. It used to be the hardcoded 'seseri-v4' *and* on the never-delete list,
 * which meant the shell cache could never be pruned: superseded hashed assets
 * accumulated forever, and non-hashed files (manifest, icons, privacy-policy)
 * stayed cache-first with no revalidation until someone bumped the constant
 * by hand.
 */
const AUDIO_CACHE = 'seseri-audio';

/** Short stable digest of the manifest's revisions/urls. */
function buildTag(): string {
  let h = 0x811c9dc5;
  for (const e of precacheEntries) {
    const s = e.url + '|' + (e.revision ?? '');
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
  }
  return (h >>> 0).toString(36);
}

const SHELL_PREFIX = 'seseri-shell-';
const CACHE = SHELL_PREFIX + buildTag();
const BASE = new URL('./', sw.location.href).pathname;
const SHELL = BASE; // offline fallback for navigations

/**
 * Hashed build output is immutable, so cache-first is correct for it. Everything
 * else same-origin (manifest, icons, privacy-policy.html) must revalidate, or it
 * stays stale until the cache name changes.
 */
function isImmutable(pathname: string): boolean {
  return /-[A-Za-z0-9_-]{8,}\.(?:js|css|woff2)$/.test(pathname);
}

/**
 * Fill this build's shell, or fail without leaving one behind.
 *
 * A hashed file an earlier build already stored is copied over, so a release
 * costs only what changed in it. The rest is asked for past the HTTP cache where
 * the name does not change: the host lets files be reused for ten minutes, and an
 * update soon after a visit would pair the previous index.html with new scripts.
 */
async function precache(): Promise<void> {
  const urls = new Set<string>([BASE]);
  for (const e of precacheEntries) urls.add(new URL(e.url, sw.location.href).pathname);

  const existed = await caches.has(CACHE);
  const shells = (await caches.keys()).filter((k) => k.startsWith(SHELL_PREFIX));
  const earlier = await Promise.all(shells.map((k) => caches.open(k)));
  const cache = await caches.open(CACHE);
  try {
    const missing: Array<string | Request> = [];
    for (const u of urls) {
      if (!isImmutable(u)) {
        missing.push(new Request(u, { cache: 'reload' }));
        continue;
      }
      const hits = await Promise.all(earlier.map((c) => c.match(u, { ignoreVary: true })));
      const held = hits.find(Boolean);
      if (held) await cache.put(u, held);
      else missing.push(u);
    }
    await cache.addAll(missing);
  } catch (e) {
    // Half a shell would later pass for the previous build. When the bucket was
    // there before, a running worker is serving from it.
    if (!existed) await caches.delete(CACHE);
    throw e;
  }
}

sw.addEventListener('install', (event) => {
  event.waitUntil(precache());
  void sw.skipWaiting();
});

/**
 * Which caches this build has finished with.
 *
 * The Cache API belongs to the origin, and other apps are served from the same
 * one, so only names this app gives its caches are considered. The previous
 * shell stays for one more release: a tab still open on it may yet ask for a
 * language file whose hashed name the host no longer serves. `keys()` returns
 * caches in creation order, which is what makes the last one the previous one.
 */
function obsolete(keys: string[]): string[] {
  const previous = keys.filter((k) => k.startsWith(SHELL_PREFIX) && k !== CACHE).pop();
  const keep = new Set([CACHE, AUDIO_CACHE, previous]);
  return keys.filter((k) => k.startsWith('seseri-') && !keep.has(k));
}

sw.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(obsolete(keys).map((k) => caches.delete(k))))
      .then(() => sw.clients.claim()),
  );
});

/**
 * Look in this build's cache first. `caches.match` goes through them in creation
 * order, so on its own it would answer with the previous build's page. Only a
 * hashed name is worth looking for beyond it.
 *
 * `Vary` is ignored because a stored file is the same whoever asks, while a host
 * that sends `Vary: Origin` would hide every precached script from the page.
 */
async function fromCache(
  req: Request | string,
  options: CacheQueryOptions = {},
): Promise<Response | undefined> {
  const opts = { ...options, ignoreVary: true };
  const hit = await (await caches.open(CACHE)).match(req, opts);
  if (hit) return hit;
  const { pathname } = new URL(typeof req === 'string' ? req : req.url, sw.location.href);
  return isImmutable(pathname) ? caches.match(req, opts) : undefined;
}

sw.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== sw.location.origin) return; // APIs/media handled elsewhere (P3)

  /**
   * Sync must never be cached. Today the worker lives on another origin and is
   * skipped above, but a same-origin deployment (a path-based proxy, or the
   * headless smoke, which has to stay same-origin to satisfy the CSP) would
   * otherwise land here — where stale-while-revalidate happily replays a
   * previous device's blob, and a cache miss falls back to the app shell,
   * handing the client an HTML page it decodes as ciphertext.
   */
  if (url.pathname.endsWith('/v1/sync')) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          // An error page stored here would be what this URL opens to offline,
          // in place of the app shell the fallback below serves.
          // Keyed without the query: every feed deep link carries its own
          // `?rss=…`, and storing each one grew this cache by one full page per
          // feed ever opened, until the next build. The page is the same.
          if (res.ok) {
            const copy = res.clone();
            void caches.open(CACHE).then((c) => c.put(url.origin + url.pathname, copy));
          }
          return res;
        })
        .catch(
          async () =>
            (await fromCache(req, { ignoreSearch: true })) ??
            (await fromCache(SHELL)) ??
            Response.error(),
        ),
    );
    return;
  }

  const store = (res: Response): Response => {
    // 200 only: `cache.put` rejects a 206 from a range request.
    if (res.status === 200 && res.type === 'basic') {
      const copy = res.clone();
      void caches.open(CACHE).then((c) => c.put(req, copy));
    }
    return res;
  };

  event.respondWith(
    fromCache(req).then((hit) => {
      if (hit && isImmutable(url.pathname)) return hit;
      if (hit) {
        // Stale-while-revalidate: serve immediately, refresh in the background.
        event.waitUntil(
          fetch(req)
            .then(store)
            .catch(() => undefined),
        );
        return hit;
      }
      return fetch(req).then(store);
    }),
  );
});
