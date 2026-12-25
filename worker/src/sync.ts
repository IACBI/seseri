import { Hono } from 'hono';
import type { Env } from './env';
import { clientKey, networkKey, rateLimited } from './ratelimit';
import { readCapped } from './safe-fetch';

/**
 * Cross-device sync storage.
 *
 *   GET    /v1/sync   → the stored ciphertext, ETag: "<rev>"
 *   PUT    /v1/sync   → replace it, guarded by If-Match: "<rev>"
 *   DELETE /v1/sync   → erase it; from then on the id answers 410
 *
 * The worker is a dumb, authenticated-by-possession blob store: it never sees
 * the pairing code, never sees plaintext, and cannot enumerate anything. There
 * is deliberately no "create a code" endpoint — a code exists client-side the
 * moment it is generated, and the server first hears about it on the first PUT.
 *
 * `If-Match` is not decoration. Without compare-and-set, two devices that both
 * pull rev 5 and both push would have the second write silently discard the
 * first one's entries: no error, no conflict, just lost listening history.
 *
 * A deleted row stays as a marker, `size` 0 and an empty blob, which no upload
 * can produce. With the row simply gone, the next device still paired would
 * find nothing stored and upload everything again.
 */

const MAX_BLOB_BYTES = 128 * 1024;

/** base64url of the 32-byte HKDF output. */
const SYNC_ID = /^[A-Za-z0-9_-]{43}$/;

/** A row nobody has touched in this long is an abandoned pairing. */
export const RETENTION_MS = 180 * 24 * 60 * 60 * 1000;

/**
 * A row that was created and never written again (rev 1) is either a pairing
 * whose second device never showed up or somebody filling the table: a device
 * in real use pushes on every change, so its rev climbs within minutes. Seven
 * days is generous for the first, and cuts the lifetime of the second from 180
 * days to one week.
 */
export const UNTOUCHED_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

const RATE_LIMITED = { error: 'rate limited' } as const;
const DELETED = { error: 'sync data deleted' } as const;

/** Per client prefix, and per code so one leaked code cannot be hammered. */
const SYNC_IP_PER_MIN = 60;
const SYNC_ID_PER_MIN = 120;

/**
 * Creating a row is the one unauthenticated way to make the server store
 * something: the id is whatever the caller invents. A person pairs a handful of
 * devices in a lifetime, so the per-address allowance is small and long — the
 * per-minute budget above would let one address mint 60 rows a minute.
 */
const CREATE_PER_WINDOW = 5;
const CREATE_WINDOW_MS = 60 * 60 * 1000;
/**
 * The same allowance for a whole IPv6 /48 (see `networkKey`), so a customer
 * holding thousands of /64s still gets one budget. Four times the per-address
 * one: a household behind a single /48 pairs a few devices, not dozens an hour.
 */
const CREATE_PER_NETWORK_WINDOW = 20;

/**
 * Ceiling on the whole table, a backstop for what the per-address budget cannot
 * see (many addresses). Sized for D1's free plan, where a database holds 500 MB:
 * indexes and half-empty pages add up to about 2 KB a row on top of the blobs,
 * and existing rows go on growing after creations stop. Overridable per
 * deployment with `SYNC_MAX_ROWS` / `SYNC_MAX_BYTES`.
 */
export const MAX_ROWS = 50_000;
export const MAX_TOTAL_BYTES = 250 * 1024 * 1024;

/**
 * The answer to "is the table full" is cached per isolate. Counting means
 * scanning every row, and D1 bills rows read; creations are already rare, so a
 * short cache holds the cost to a scan per isolate per half-minute at most. It
 * is a soft cap by design: a burst inside the window can overshoot by what one
 * window of creations allows.
 */
const FULL_CACHE_MS = 30_000;
let fullCache: { at: number; full: boolean } | null = null;

/** Forget the cached verdict. For tests. */
export function resetCapacityCache(): void {
  fullCache = null;
}

async function tableFull(env: Env, now: number): Promise<boolean> {
  if (fullCache && now - fullCache.at < FULL_CACHE_MS) return fullCache.full;
  const maxRows = Number(env.SYNC_MAX_ROWS) || MAX_ROWS;
  const maxBytes = Number(env.SYNC_MAX_BYTES) || MAX_TOTAL_BYTES;
  const t = await env.DB.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS bytes FROM sync')
    .first<{ n: number; bytes: number }>();
  const full = !!t && (t.n >= maxRows || t.bytes >= maxBytes);
  fullCache = { at: now, full };
  return full;
}

type SyncApp = { Bindings: Env; Variables: { syncId: string } };

function headers(extra: Record<string, string> = {}): Record<string, string> {
  // Every device needs the server clock to correct its own; the blob itself
  // must never reach the shared edge cache.
  return { 'cache-control': 'no-store', 'x-sync-time': String(Date.now()), ...extra };
}

async function sha256Hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** `"0"` means create. Rejects `*`, empty and anything non-numeric. */
function parseRev(raw: string): number | null {
  const m = /^"?(\d{1,15})"?$/.exec(raw.trim());
  return m?.[1] === undefined ? null : Number(m[1]);
}

/** D1 hands BLOB columns back as an ArrayBuffer; be tolerant of a plain array. */
function toBytes(v: unknown): Uint8Array {
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  if (Array.isArray(v)) return Uint8Array.from(v as number[]);
  return new Uint8Array(0);
}

export const syncRoutes = new Hono<SyncApp>();

syncRoutes.use('*', async (c, next) => {
  // Kill switch first: a disabled deployment must answer even a malformed
  // request the same way, and must not touch D1 or the limiters.
  if (c.env.SYNC_DISABLED === '1') return c.json({ error: 'sync disabled' }, 503, headers());

  const id = c.req.header('x-sync-id') ?? '';
  if (!SYNC_ID.test(id)) return c.json({ error: 'bad sync id' }, 400, headers());

  const ip = c.req.header('cf-connecting-ip') ?? '';
  if (
    ip &&
    (await rateLimited(c.env.LIMITERS, c.env.SYNC_IP, 'sync-ip', clientKey(ip), SYNC_IP_PER_MIN))
  ) {
    return c.json(RATE_LIMITED, 429, headers({ 'retry-after': '60' }));
  }
  // Hashed, never raw: the limiter key is one more place the id would sit, and
  // the id is the bearer token for the whole row.
  const codeKey = await sha256Hex(id);
  if (await rateLimited(c.env.LIMITERS, c.env.SYNC_ID, 'sync-id', codeKey, SYNC_ID_PER_MIN)) {
    return c.json(RATE_LIMITED, 429, headers({ 'retry-after': '60' }));
  }

  c.set('syncId', id);
  await next();
});

async function currentRow(
  env: Env,
  id: string,
): Promise<{ rev: number; blob: Uint8Array; deleted: boolean } | null> {
  const row = await env.DB.prepare('SELECT rev, blob, size FROM sync WHERE id = ?')
    .bind(id)
    .first<{ rev: number; blob: unknown; size: number }>();
  return row ? { rev: row.rev, blob: toBytes(row.blob), deleted: row.size === 0 } : null;
}

function blobResponse(bytes: Uint8Array, rev: number, status: 200 | 409): Response {
  return new Response(bytes as unknown as BodyInit, {
    status,
    headers: headers({
      'content-type': 'application/octet-stream',
      etag: '"' + rev + '"',
      ...(status === 409 ? { 'x-sync-conflict': '1' } : {}),
    }),
  });
}

syncRoutes.get('/', async (c) => {
  const row = await currentRow(c.env, c.get('syncId'));
  // Not an error: a freshly paired device asks before anything has been pushed.
  if (!row) return c.json({ error: 'no sync data' }, 404, headers());
  if (row.deleted) return c.json(DELETED, 410, headers());
  return blobResponse(row.blob, row.rev, 200);
});

syncRoutes.put('/', async (c) => {
  const id = c.get('syncId');

  const ct = (c.req.header('content-type') ?? '').toLowerCase();
  if (!ct.startsWith('application/octet-stream')) {
    return c.json({ error: 'unsupported media type' }, 415, headers());
  }

  // Cheap reject on the declared size, then again on what actually arrived —
  // content-length can be absent or a lie.
  const declared = Number(c.req.header('content-length'));
  if (Number.isFinite(declared) && declared > MAX_BLOB_BYTES) {
    return c.json({ error: 'payload too large' }, 413, headers());
  }

  const rev = parseRev(c.req.header('if-match') ?? '');
  if (rev === null) return c.json({ error: 'bad if-match' }, 400, headers());

  // Streamed against the cap rather than buffered whole: without a declared
  // length, `arrayBuffer()` would hold any size of upload in memory before the
  // check below ever ran.
  let body: Uint8Array;
  try {
    body = await readCapped(c.req.raw, MAX_BLOB_BYTES);
  } catch (e) {
    const reason = (e as Error).message;
    if (reason === 'too large') return c.json({ error: 'payload too large' }, 413, headers());
    if (reason === 'read timeout') return c.json({ error: 'upload timeout' }, 408, headers());
    return c.json({ error: 'busy' }, 503, headers({ 'retry-after': '5' }));
  }
  if (body.byteLength === 0) return c.json({ error: 'empty payload' }, 400, headers());

  const now = Date.now();

  if (rev === 0) {
    // Counted before the write, so a refused creation never reaches D1. An
    // empty address is `wrangler dev` or a test, as in the middleware.
    const ip = c.req.header('cf-connecting-ip') ?? '';
    if (
      ip &&
      (await rateLimited(
        c.env.LIMITERS,
        c.env.SYNC_IP,
        'sync-create',
        clientKey(ip),
        CREATE_PER_WINDOW,
        { windowMs: CREATE_WINDOW_MS },
      ))
    ) {
      return c.json(RATE_LIMITED, 429, headers({ 'retry-after': '3600' }));
    }
    // Checked second, so an address hammering past its own budget is refused
    // before it can spend the allowance of everyone else in its /48.
    const net = ip ? networkKey(ip) : null;
    if (
      net &&
      (await rateLimited(
        c.env.LIMITERS,
        c.env.SYNC_IP,
        'sync-create-net',
        net,
        CREATE_PER_NETWORK_WINDOW,
        { windowMs: CREATE_WINDOW_MS },
      ))
    ) {
      return c.json(RATE_LIMITED, 429, headers({ 'retry-after': '3600' }));
    }
    if (await tableFull(c.env, now)) {
      return c.json({ error: 'sync is full' }, 503, headers({ 'retry-after': '3600' }));
    }
  }

  const write =
    rev === 0
      ? c.env.DB.prepare(
          'INSERT INTO sync (id, rev, blob, size, updated_at) VALUES (?, 1, ?, ?, ?) ' +
            'ON CONFLICT(id) DO NOTHING',
        ).bind(id, body, body.byteLength, now)
      : c.env.DB.prepare(
          'UPDATE sync SET blob = ?, size = ?, rev = rev + 1, updated_at = ? ' +
            'WHERE id = ? AND rev = ? AND size > 0',
        ).bind(body, body.byteLength, now, id, rev);

  const res = await write.run();
  if ((res.meta.changes ?? 0) === 0) {
    // Somebody else wrote first. Hand back the winning blob so the client can
    // merge and retry in one more round trip instead of two.
    const row = await currentRow(c.env, id);
    if (!row) return c.json({ error: 'bad if-match' }, 400, headers());
    if (row.deleted) return c.json(DELETED, 410, headers());
    return blobResponse(row.blob, row.rev, 409);
  }

  return c.body(null, 204, headers({ etag: '"' + (rev === 0 ? 1 : rev + 1) + '"' }));
});

syncRoutes.delete('/', async (c) => {
  // Only a row that exists leaves a marker, or anyone could fill the table with
  // made-up ids.
  await c.env.DB.prepare(
    "UPDATE sync SET blob = x'', size = 0, rev = rev + 1, updated_at = ? " +
      'WHERE id = ? AND size > 0',
  )
    .bind(Date.now(), c.get('syncId'))
    .run();
  // Always 204, row or no row: a 404 here would tell a prober which ids exist.
  return c.body(null, 204, headers());
});

/**
 * Daily cron. D1 has no TTL, and an abandoned pairing would sit there forever.
 * Rows never written after creation go on the short clock; both predicates ride
 * the `updated_at` index. A deletion marker always gets the long one, since a
 * device that has been away has to find it.
 */
export async function sweepSync(db: D1Database, now: number = Date.now()): Promise<number> {
  const res = await db
    .prepare('DELETE FROM sync WHERE updated_at < ? OR (rev <= 1 AND size > 0 AND updated_at < ?)')
    .bind(now - RETENTION_MS, now - UNTOUCHED_RETENTION_MS)
    .run();
  return res.meta.changes ?? 0;
}
