// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeedRequest } from '../feeds/types';
import { bindSheetHistory, initRouter, parseLocation, shareUrlFor } from './router';

const TOKEN = 'aB3dE5fG7hJ9kL1mN3pQ5rS7';
const paid = (show: string): FeedRequest => ({
  kind: 'rss',
  url: `https://www.example.com/rss/${show}?auth=${TOKEN}`,
});
const open: FeedRequest = { kind: 'rss', url: 'https://feeds.example.com/pod' };

const router = (showFeed = vi.fn(), showHome = vi.fn()) =>
  initRouter({ showFeed, showHome, showView: vi.fn() });
const popped = () => new Promise((r) => window.addEventListener('popstate', r, { once: true }));

beforeEach(() => {
  localStorage.clear();
  history.replaceState(null, '', '/');
});

describe('the address of a paid feed', () => {
  it('is not in the address bar, and a reload still opens the feed', () => {
    router().feedOpened(paid('one'));
    expect(location.href).not.toContain(TOKEN);
    expect(location.href).not.toContain('example.com');
    expect(parseLocation()).toEqual({ kind: 'feed', req: paid('one') });
  });

  it('is taken out again when a link brought it in', () => {
    history.replaceState(null, '', shareUrlFor(paid('one'), { episodeId: 'e1' }));
    expect(parseLocation()).toEqual({ kind: 'feed', req: paid('one'), episodeId: 'e1' });
    router().feedOpened(paid('one'), false);
    expect(location.href).not.toContain(TOKEN);
  });

  it('is found again for each entry when going back', async () => {
    const showFeed = vi.fn();
    const r = router(showFeed);
    r.feedOpened(paid('one'));
    r.goHome();
    r.feedOpened(paid('two'));
    const home = popped();
    history.back();
    await home;
    const first = popped();
    history.back();
    await first;
    expect(showFeed).toHaveBeenLastCalledWith(paid('one'));
  });

  it('changes with the feed when one replaces another', () => {
    const r = router();
    r.feedOpened(paid('one'));
    const before = location.search;
    r.feedOpened(paid('two'));
    expect(location.search).not.toBe(before);
    expect(parseLocation()).toEqual({ kind: 'feed', req: paid('two') });
  });

  it('stays out of the entry the player sheet adds', () => {
    router().feedOpened(paid('one'));
    bindSheetHistory({ open: vi.fn(), close: vi.fn(), isOpen: () => false }).opened();
    expect(location.href).not.toContain(TOKEN);
    expect(parseLocation()).toEqual({ kind: 'feed', req: paid('one') });
  });

  it('is taken out when going back to an entry from before', async () => {
    const r = router();
    history.replaceState(null, '', shareUrlFor(paid('one')));
    r.viewOpened('library');
    history.pushState(null, '', '/?view=queue');
    history.replaceState(null, '', shareUrlFor(paid('one')));
    history.pushState(null, '', '/');
    const back = popped();
    history.back();
    await back;
    expect(location.href).not.toContain(TOKEN);
    expect(parseLocation()).toEqual({ kind: 'feed', req: paid('one') });
  });

  it('is not what the key is made from, so the key cannot confirm a guess', () => {
    router().feedOpened(paid('one'));
    const before = location.search;
    localStorage.clear(); // as another browser, or after "clear all data"
    expect(parseLocation()).toEqual({ kind: 'home' });
    history.replaceState(null, '', '/');
    router().feedOpened(paid('one'));
    expect(location.search).not.toBe(before);
  });

  it('keeps one key, so history and bookmarks go on working', () => {
    const r = router();
    r.feedOpened(paid('one'));
    const first = location.search;
    r.feedOpened(paid('two'));
    r.feedOpened(paid('one'));
    expect(location.search).toBe(first);
  });

  it('survives a list that is not one', () => {
    localStorage.setItem('pp_private_links', '[null,{"key":1},"x"]');
    router().feedOpened(paid('one'));
    expect(parseLocation()).toEqual({ kind: 'feed', req: paid('one') });
  });

  it('still works when the browser refuses to store anything', () => {
    const refuse = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied');
    });
    try {
      router().feedOpened(paid('one'));
      expect(location.href).not.toContain(TOKEN);
      expect(parseLocation()).toEqual({ kind: 'feed', req: paid('one') });
    } finally {
      refuse.mockRestore();
    }
  });

  it('is in the link the listener chose to share', () => {
    expect(shareUrlFor(paid('one'))).toContain(TOKEN);
  });
});

it('a public feed keeps its address, so the address bar can be shared', () => {
  router().feedOpened(open);
  expect(location.search).toBe('?rss=' + encodeURIComponent('https://feeds.example.com/pod'));
});
