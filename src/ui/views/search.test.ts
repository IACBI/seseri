// @vitest-environment jsdom
/**
 * The search box's own 30 s timeout.
 *
 * It aborted `searchAbort` — whichever search was current when the timer fired,
 * not the one that started it — and a search it did abort was treated like one
 * the listener abandoned: the button stayed disabled on "…" and the spinner
 * stayed up, with no error to retry from.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SearchResult } from '../../feeds/types';

interface Pending {
  signal: AbortSignal;
  resolve(rows: SearchResult[]): void;
}

const pending = vi.hoisted((): Pending[] => []);
const searchPodcasts = vi.hoisted(() => vi.fn());
vi.mock('../../feeds/itunes', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../feeds/itunes')>()),
  searchPodcasts,
}));

const topicShows = vi.hoisted(() => vi.fn());
vi.mock('../../feeds/topics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../feeds/topics')>()),
  topicShows,
}));

import { TOPIC_KEYS } from '../../feeds/topics';
import { renderShell } from '../shell';
import { initSearchView, type SearchView } from './search';

const ROW: SearchResult = {
  collectionId: 1234567,
  collectionName: 'Found It',
  artistName: 'Someone',
  artworkUrl100: '',
};

let input: HTMLInputElement;
let button: HTMLButtonElement;
let list: HTMLElement;
let view: SearchView;

function search(term: string): void {
  input.value = term;
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
}

beforeEach(() => {
  pending.length = 0;
  searchPodcasts.mockReset();
  searchPodcasts.mockImplementation(
    (_term: string, signal: AbortSignal) =>
      new Promise<SearchResult[]>((resolve, reject) => {
        pending.push({ signal, resolve });
        signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      }),
  );
  document.body.innerHTML = '<div id="app"></div>';
  renderShell(document.getElementById('app') as HTMLElement);
  topicShows.mockReset();
  topicShows.mockResolvedValue([ROW]);
  view = initSearchView({ openFeed: () => undefined });
  input = document.getElementById('searchInput') as HTMLInputElement;
  button = document.getElementById('searchBtn') as HTMLButtonElement;
  list = document.getElementById('resultsList') as HTMLElement;
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/** `aria-disabled`: the button keeps the focus of whoever pressed it. */
const busy = (): boolean => button.getAttribute('aria-disabled') === 'true';

describe('coming to Search again after a show was opened from it', () => {
  it('puts the keyboard in the box, not on the old result', async () => {
    search('hello');
    pending[0]?.resolve([ROW]);
    await vi.advanceTimersByTimeAsync(0);
    const row = list.querySelector<HTMLElement>('.row');
    expect(row).not.toBeNull();
    row?.click();
    expect(view.focusTarget?.()).toBe(input);
  });
});

describe('a search that never answers', () => {
  it('ends in an error with the button usable again', async () => {
    search('history');
    expect(busy()).toBe(true);

    await vi.advanceTimersByTimeAsync(30_000);

    expect(busy()).toBe(false);
    expect(list.getAttribute('aria-busy')).toBe('false');
    expect(list.querySelector('.empty-state--error')).not.toBeNull();
  });

  it('is not cut short by the timer of an earlier search', async () => {
    search('first');
    await vi.advanceTimersByTimeAsync(20_000);
    search('second'); // replaces the first, which is abandoned
    expect(pending[0]?.signal.aborted).toBe(true);

    // The first search's 30 s mark: the second has been running for 10.
    await vi.advanceTimersByTimeAsync(11_000);
    expect(pending[1]?.signal.aborted).toBe(false);

    pending[1]?.resolve([ROW]);
    await vi.advanceTimersByTimeAsync(0);

    expect(list.textContent).toContain('Found It');
    expect(busy()).toBe(false);
  });
});

describe('a topic opened from Home while a search is still running', () => {
  it('is not overwritten when that search comes back empty', async () => {
    search('something slow');
    const earlier = pending[0]!;

    view.showTopic(TOPIC_KEYS[0]!);
    await vi.advanceTimersByTimeAsync(0);
    expect(list.querySelector('.topic-chip[aria-pressed="true"]')).not.toBeNull();
    expect(list.querySelectorAll('.row')).toHaveLength(1);

    // The search that was left behind answers "nothing found" afterwards.
    earlier.resolve([]);
    await vi.advanceTimersByTimeAsync(0);

    expect(earlier.signal.aborted).toBe(true);
    expect(list.querySelectorAll('.row')).toHaveLength(1);
    expect(list.textContent).not.toContain('…');
    expect(busy()).toBe(false);
  });
});

describe('the topic chips', () => {
  const chip = (i: number): HTMLButtonElement =>
    list.querySelectorAll<HTMLButtonElement>('.topic-chip')[i] as HTMLButtonElement;
  beforeEach(() => view.onShow?.());

  it('work with text in the box, which they replace', async () => {
    input.value = 'half a wo';
    chip(1).click();
    await vi.waitFor(() => expect(list.querySelectorAll('.row')).toHaveLength(1));
    expect(input.value).toBe('');
    expect(chip(1).getAttribute('aria-pressed')).toBe('true');
  });

  it('load again on coming back to a topic that had failed', async () => {
    topicShows.mockRejectedValueOnce(new Error('down'));
    chip(0).click();
    await vi.waitFor(() => expect(list.querySelector('[role="alert"]')).not.toBeNull());

    view.onShow?.();
    await vi.waitFor(() => expect(list.querySelectorAll('.row')).toHaveLength(1));
  });
});
