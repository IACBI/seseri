// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

beforeEach(() => {
  localStorage.clear();
  vi.resetModules();
});

describe('after a wipe', () => {
  it('nothing still in memory can write itself back before the reload', async () => {
    const { setProgress, saveProgressNow } = await import('./progress');
    const { setSetting, saveSettings } = await import('../state/settings');
    const { setLastPlayed } = await import('./progress');
    const { hardReset } = await import('./reset');
    setProgress('e1', 1234);
    setSetting('theme', 'light');
    saveProgressNow();
    saveSettings();
    expect(localStorage.length).toBeGreaterThan(0);

    await hardReset();
    // What `beforeunload` and `pagehide` run, and a tick that arrives late.
    setProgress('e1', 1240);
    setLastPlayed('f1', 'e1');
    saveSettings();
    saveProgressNow();

    expect(Object.keys(localStorage)).toEqual([]);
  });
});

describe('a browser told to block site data', () => {
  // Chrome and Firefox throw on reading the property itself, so `typeof` does too.
  beforeEach(() => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('is treated as having no storage, not as an error', async () => {
    const { local } = await import('./local');

    expect(local.get('pp_settings', 'fallback')).toBe('fallback');
    expect(local.keys('pp_last_')).toEqual([]);
    expect(local.writeAll([['a', '1']])).toBe(false);
    expect(() => {
      local.set('a', 1);
      local.rawSet('a', '1');
      local.remove('a');
      local.clear();
    }).not.toThrow();
  });

  it('still loads every store the app starts with', async () => {
    const { loadSettings } = await import('../state/settings');
    const { loadProgress } = await import('./progress');
    const { loadPlayed } = await import('./played');
    const { loadSubscriptions } = await import('./subscriptions');
    const { loadQueue } = await import('../state/queue');
    const { loadInbox } = await import('../feeds/inbox');

    expect(() => {
      loadSettings();
      loadProgress();
      loadPlayed();
      loadSubscriptions();
      loadQueue();
      loadInbox();
    }).not.toThrow();
  });
});
