// @vitest-environment jsdom
/**
 * The ways a search can stop without answering.
 *
 * `settle()` returned early for any aborted search, which is right when a newer
 * search replaced it and wrong for the two other aborts: the 30 s deadline
 * (the "Searching…" box and the disabled button stayed for good) and the reader
 * clearing the box (the button stayed disabled, showing "…", over a screen that
 * had already gone back to the topics).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const searchPodcasts = vi.hoisted(() => vi.fn());
vi.mock('../../feeds/itunes', () => ({ searchPodcasts }));

import { t } from '../../i18n';
import { renderShell } from '../shell';
import { initSearchView } from './search';

/** A request that only ends when it is aborted. */
function hang(_term: string, signal: AbortSignal): Promise<never> {
  return new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  });
}

let input: HTMLInputElement;
let btn: HTMLButtonElement;
let list: HTMLElement;

/** Enter, not the button: a running search holds the button but not the box. */
function submit(term: string): void {
  input.value = term;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
}

/** `aria-disabled`, not `disabled`, which would drop the focus of whoever pressed it. */
const busy = (): boolean => btn.getAttribute('aria-disabled') === 'true';

async function tick(ms = 0): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}

beforeEach(() => {
  document.body.innerHTML = '<div id="app"></div>';
  renderShell(document.getElementById('app') as HTMLElement);
  searchPodcasts.mockReset();
  searchPodcasts.mockImplementation(hang);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  initSearchView({ openFeed: vi.fn() });
  input = document.getElementById('searchInput') as HTMLInputElement;
  btn = document.getElementById('searchBtn') as HTMLButtonElement;
  list = document.getElementById('resultsList') as HTMLElement;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('an address the app cannot open', () => {
  it('is refused on the spot and never leaves the device as a search term', async () => {
    submit('http://feeds.example.com/show?token=s3cret-subscriber-key');
    await tick();

    expect(searchPodcasts).not.toHaveBeenCalled();
    expect(list.querySelector('[role="alert"]')?.textContent).toBe(t('err_address'));
    expect(busy()).toBe(false);
    expect(list.textContent).not.toContain('s3cret');
  });

  it('replaces a search that was still running', async () => {
    submit('hello');
    submit('feed://example.com/rss');
    await tick();

    expect(searchPodcasts).toHaveBeenCalledTimes(1);
    expect(list.textContent).toBe(t('err_address'));
    expect(busy()).toBe(false);
  });
});

describe('an address the app opens directly', () => {
  it('stays in the box to be corrected, and ends the search before it', async () => {
    submit('hello');
    submit('https://feeds.example.com/show.xml');
    await tick();
    expect(list.textContent).toBe('');
    expect(busy()).toBe(false);
    expect(input.value).toBe('https://feeds.example.com/show.xml');
  });
});

describe('a search that never answers', () => {
  it('ends in an error with a retry at the deadline', async () => {
    submit('hello');
    expect(busy()).toBe(true);

    await tick(30_001);

    expect(list.querySelector('.empty-state--error')).not.toBeNull();
    expect(list.querySelector('.retry-btn')).not.toBeNull();
    expect(busy()).toBe(false);
    expect(list.getAttribute('aria-busy')).toBe('false');
  });

  it("is not cut short by the previous search's timer", async () => {
    // The second search answers 25 s after it starts.
    searchPodcasts.mockImplementation((term: string, signal: AbortSignal) => {
      if (term !== 'second') return hang(term, signal);
      return new Promise((resolve, reject) => {
        const answer = setTimeout(
          () =>
            resolve([
              {
                collectionId: 1,
                collectionName: 'Second show',
                artistName: 'A',
                artworkUrl100: '',
              },
            ]),
          25_000,
        );
        signal.addEventListener('abort', () => {
          clearTimeout(answer);
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
    });
    submit('first');
    await tick(10_000);
    submit('second');

    // The first search's 30 s runs out at 30 000 ms; the second answers at 35 000.
    await tick(25_001);

    expect(list.textContent).toContain('Second show');
    expect(list.querySelector('.empty-state--error')).toBeNull();
  });
});

describe('clearing the box mid-search', () => {
  it('frees the button the aborted search had disabled', async () => {
    submit('hello');
    expect(busy()).toBe(true);

    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();

    expect(busy()).toBe(false);
    expect(btn.textContent).not.toBe('...');
    expect(list.getAttribute('aria-busy')).toBe('false');
  });
});

describe('keyboard focus on Search', () => {
  it('stays on the button through a search, which a second press does not restart', async () => {
    input.value = 'hello';
    btn.focus();
    btn.click();
    expect(document.activeElement).toBe(btn);
    btn.click();
    expect(searchPodcasts).toHaveBeenCalledTimes(1);
  });

  it('goes to the search button when Retry is pressed and goes away', async () => {
    submit('hello');
    await tick(30_001);
    const retry = list.querySelector('.retry-btn') as HTMLButtonElement;
    retry.focus();
    retry.click();
    expect(list.querySelector('.retry-btn')).toBeNull();
    expect(document.activeElement).toBe(btn);
  });

  it('stays on a topic whose shows are loading', () => {
    input.value = '';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const chip = (): HTMLButtonElement =>
      list.querySelectorAll<HTMLButtonElement>('.topic-chip')[2] as HTMLButtonElement;
    const before = chip();
    before.focus();
    before.click();
    expect(chip()).not.toBe(before);
    expect(document.activeElement).toBe(chip());
  });
});

describe('what a screen reader hears', () => {
  const status = (): string =>
    document.querySelector('#view-search [role="status"]')?.textContent ?? '';

  it('is the number of results, not every row of them', async () => {
    searchPodcasts.mockResolvedValue(
      [1, 2].map((n) => ({
        collectionId: n,
        collectionName: 'Show ' + n,
        artistName: 'A',
        artworkUrl100: '',
      })),
    );
    submit('hello');
    expect(status()).toBe(t('searching'));
    await tick();
    expect(list.querySelectorAll('.row')).toHaveLength(2);
    expect(status()).toBe(t('search_count', 2));
    expect(list.getAttribute('aria-live')).toBeNull();
  });
});
