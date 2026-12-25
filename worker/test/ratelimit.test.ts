import { env, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RateLimiterDO } from '../src/ratelimit';

/**
 * The counter itself, driven by a clock. The route tests show that a budget is
 * enforced; these show how long a caller is told to stay away, which is what
 * decides the budget a busy client really gets: `rateLimited` refuses from
 * memory for exactly that long.
 */

const MINUTE = 60_000;
/**
 * The start of a window, so a test controls where in it each call lands. Ahead
 * of the real clock, because the runtime moves an alarm set in the past to now.
 */
const T0 = (Math.floor(Date.now() / MINUTE) + 60) * MINUTE;

function limiter(name: string): DurableObjectStub<RateLimiterDO> {
  return env.LIMITERS.get(env.LIMITERS.idFromName(name));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T0);
});
afterEach(() => vi.useRealTimers());

describe('take', () => {
  it('gives a client that keeps asking its budget in every minute, not every other', async () => {
    const perMinute = [0, 0, 0, 0];
    await runInDurableObject(limiter('steady'), (o: RateLimiterDO) => {
      let refusedUntil = 0;
      for (let t = 0; t < perMinute.length * MINUTE; t += 500) {
        vi.setSystemTime(T0 + t);
        if (Date.now() < refusedUntil) continue;
        const wait = o.take(60);
        if (wait > 0) refusedUntil = Date.now() + wait;
        else perMinute[Math.floor(t / MINUTE)]!++;
      }
    });

    expect(perMinute[0]).toBe(60);
    for (const allowed of perMinute.slice(1)) {
      expect(allowed).toBeGreaterThan(50);
      expect(allowed).toBeLessThanOrEqual(61);
    }
  });

  it('names a wait after which one more request fits, and not before', async () => {
    await runInDurableObject(limiter('wait'), (o: RateLimiterDO) => {
      for (let i = 0; i < 60; i++) expect(o.take(60)).toBe(0);
      const at = T0 + MINUTE + 1_500;
      vi.setSystemTime(at);
      expect(o.take(60)).toBe(0);
      expect(o.take(60)).toBe(0);

      const wait = o.take(60);
      expect(wait).toBeGreaterThan(400);
      expect(wait).toBeLessThan(600);
      vi.setSystemTime(at + wait - 3);
      expect(o.take(60)).toBeGreaterThan(0);
      vi.setSystemTime(at + wait);
      expect(o.take(60)).toBe(0);
    });
  });

  it('holds a caller that spent this window until the window ends', async () => {
    await runInDurableObject(limiter('spent'), (o: RateLimiterDO) => {
      for (let i = 0; i < 60; i++) o.take(60);
      vi.setSystemTime(T0 + 15_000);
      expect(o.take(60)).toBe(45_000);
    });
  });
});

describe('takeWindow', () => {
  it('deletes its record once the window is over', async () => {
    // One record per address that ever created a pairing, kept for good,
    // is storage nobody frees.
    const stub = limiter('window');
    await runInDurableObject(stub, async (o: RateLimiterDO, state) => {
      expect(await o.takeWindow(5, 60 * MINUTE)).toBe(0);
      expect(await o.takeWindow(5, 60 * MINUTE)).toBe(0);
      expect(await state.storage.getAlarm()).toBe(T0 + 60 * MINUTE);
      expect((await state.storage.list()).size).toBe(1);
    });

    expect(await runDurableObjectAlarm(stub)).toBe(true);
    await runInDurableObject(stub, async (_o, state) => {
      expect((await state.storage.list()).size).toBe(0);
    });
  });
});
