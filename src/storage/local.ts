/** Safe localStorage wrapper — ported from legacy `store` (quota-aware). */

/**
 * Absent in the node test environment (and in some embedded webviews). Checked
 * per call rather than once at import: test files pick their own environment,
 * so the answer is not the same for every importer.
 *
 * Inside a `try` because a browser told to block site data throws on the mere
 * mention of `localStorage`, `typeof` included.
 */
function unavailable(): boolean {
  try {
    return typeof localStorage === 'undefined';
  } catch {
    return true;
  }
}

let stopped = false;

/**
 * Ignore every write from here to the reload. A wipe is always followed by one,
 * and the exit handlers and throttled saves that run in between would put this
 * tab's in-memory copy straight back into the storage just emptied.
 */
export function stopWrites(): void {
  stopped = true;
}

export function writesStopped(): boolean {
  return stopped;
}

/**
 * Run `reload` when another tab, or the installed window, changes one of
 * `keys`. Every store here writes its whole map, so a tab that kept working on
 * an old copy would erase what the other one added.
 *
 * All of a store's keys have to be listed, not just the last one written: the
 * browser sends no event for a key whose value did not change.
 */
export function onOtherTabWrite(keys: readonly string[], reload: () => void): void {
  if (typeof window === 'undefined') return;
  window.addEventListener('storage', (e) => {
    // A null key is `localStorage.clear()`.
    if (e.key === null || keys.includes(e.key)) reload();
  });
}

export const local = {
  get<T>(key: string, fallback: T): T {
    try {
      const v = localStorage.getItem(key);
      return v !== null ? (JSON.parse(v) as T) : fallback;
    } catch {
      return fallback;
    }
  },
  set(key: string, val: unknown, onQuota?: () => void): void {
    if (stopped || unavailable()) return; // not a failure worth warning about
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch (e) {
      const err = e as { name?: string; code?: number };
      if (err && (err.name === 'QuotaExceededError' || err.code === 22)) {
        onQuota?.();
        try {
          localStorage.setItem(key, JSON.stringify(val));
          return;
        } catch {
          /* still full — give up quietly */
        }
      }
      console.warn('storage write failed:', key, err?.name);
    }
  },
  /**
   * Write several raw values, or none of them.
   *
   * For a restore: half of a backup on top of half of what was there before is
   * worse than either. `null` removes the key. Returns false when storage took
   * less than all of it, with everything put back as it was.
   */
  writeAll(entries: ReadonlyArray<readonly [key: string, raw: string | null]>): boolean {
    if (stopped || unavailable()) return false;
    const before = entries.map(([key]) => [key, local.rawGet(key)] as const);
    const put = (list: ReadonlyArray<readonly [string, string | null]>): void => {
      // Removals first: what they free is what the larger values may need.
      for (const [key, raw] of list) if (raw === null) localStorage.removeItem(key);
      for (const [key, raw] of list) if (raw !== null) localStorage.setItem(key, raw);
    };
    try {
      put(entries);
      return true;
    } catch {
      try {
        for (const [key] of entries) localStorage.removeItem(key);
        put(before);
      } catch {
        /* storage refuses even what it held a moment ago */
      }
      return false;
    }
  },
  rawGet(key: string): string | null {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  rawSet(key: string, val: string): void {
    if (stopped) return;
    try {
      localStorage.setItem(key, val);
    } catch {
      /* quota/private mode */
    }
  },
  /**
   * Stored keys starting with `prefix`. The only enumeration in the app: the
   * `pp_last_<feedId>` pointers are one key per feed and sync has to find them
   * all, which nothing needed before.
   */
  keys(prefix: string): string[] {
    if (unavailable()) return [];
    try {
      return Object.keys(localStorage).filter((k) => k.startsWith(prefix));
    } catch {
      return []; // private mode
    }
  },
  remove(key: string): void {
    try {
      localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  },
  clear(): void {
    try {
      localStorage.clear();
    } catch {
      /* ignore */
    }
  },
};
