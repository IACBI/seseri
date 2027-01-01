/**
 * Search view — iTunes search + Apple/RSS URL paste
 * results. Ported from `git show ed59840:src/ui/screens/search.ts`, re-skinned
 * onto the "Sinyal" design system. Favorites moved to Home/Library, so the
 * legacy fav rendering + unfav row variant + language selector are gone.
 * Element IDs kept for the smoke-test contract: searchInput, searchBtn,
 * resultsList.
 */

import type { FeedRequest, SearchResult } from '../../feeds/types';
import type { LangKey } from '../../i18n/types';
import { searchPodcasts } from '../../feeds/itunes';
import { TOPIC_KEYS, topicShows } from '../../feeds/topics';
import { isUnsupportedAddress, parseDirectInput } from '../../feeds/input-parse';
import { currentLang, t } from '../../i18n';
import { artTile, ROW_ART_PX } from '../art-tile';
import { errorText } from '../error-text';
import { h } from '../h';
import { keepFocus } from '../keep-focus';
import { stateBox } from '../states';
import { rememberPreview } from '../feed-preview';
import { must } from '../shell';
import { registerView, viewEl, type View } from '../views';

export interface SearchViewDeps {
  openFeed(req: FeedRequest): void;
}

/**
 * Generous: the iTunes proxy can be slow on a cold worker, and results render
 * progressively long before this fires.
 */
const SEARCH_DEADLINE_MS = 30000;

/** Open a result, leaving what the row already shows for the page to paint first. */
function openResultWith(deps: SearchViewDeps, p: SearchResult): void {
  const id = String(p.collectionId);
  rememberPreview(id, {
    name: p.collectionName,
    artist: p.artistName,
    art: p.artworkUrl100,
    ...(p.trackCount ? { count: p.trackCount } : {}),
  });
  deps.openFeed({ kind: 'itunes', id });
}

export interface SearchView extends View {
  /** Show the browse state with one topic's shows already open. */
  showTopic(key: LangKey): void;
}

export function initSearchView(deps: SearchViewDeps): SearchView {
  const el = viewEl('search');
  const openResult = (p: SearchResult): void => openResultWith(deps, p);
  el.innerHTML = `
    <div class="view-inner search-inner">
      <h1 class="view-title search-title" data-i18n="nav_search">Ara</h1>
      <div class="search-row">
        <input class="text-input search-input" id="searchInput" type="text"
          placeholder="Podcast adı, Apple Podcasts linki veya RSS adresi..." data-i18n-ph="search_placeholder"
          data-i18n-aria="search_label" aria-label="Podcast ara" />
        <button class="btn btn-primary search-btn" id="searchBtn" data-i18n="btn_search">Ara →</button>
      </div>
      <div class="sr-only" role="status" id="searchStatus"></div>
      <div class="results-list" id="resultsList"></div>
    </div>`;

  const input = must<HTMLInputElement>('searchInput');
  const btn = must<HTMLButtonElement>('searchBtn');
  const list = must('resultsList');
  const status = must('searchStatus');

  /**
   * One short line for a screen reader. The list itself used to be the live
   * region, which read out every row of it, name and author, on each search.
   */
  function announce(text: string): void {
    status.textContent = text;
  }

  let searchAbort: AbortController | null = null;
  // The row the user activated to open a feed — restored on back navigation.
  let lastFocusedRow: HTMLElement | null = null;

  /**
   * The topic the reader last looked at, and what it found.
   *
   * The search screen opened on nothing at all, which is the one screen a
   * podcast app should not open on: a listener who does not already know what
   * they want had no way in. Results are kept for the session so moving between
   * topics is instant, and dropped when the language changes — the topics are
   * search terms in that language, against that storefront.
   */
  const topicCache = new Map<string, SearchResult[]>();
  let topicLang = '';
  let openTopic: LangKey | null = null;
  let topicAbort: AbortController | null = null;

  /** Artwork img with a calm placeholder fallback (missing art / dead CDN). */
  function rowArt(art: string): HTMLElement {
    return artTile('row-art', art, ROW_ART_PX);
  }

  function resultRow(opts: {
    id: string;
    art: string;
    name: string;
    author: string;
    count?: string;
    onOpen: () => void;
  }): HTMLElement {
    const row = h(
      'div',
      { className: 'row', role: 'button', tabIndex: 0, dataset: { key: opts.id, act: 'open' } },
      rowArt(opts.art),
      h(
        'div',
        { className: 'row-info' },
        h('div', { className: 'row-name', attrs: { dir: 'auto' } }, opts.name || '—'),
        h('div', { className: 'row-sub', attrs: { dir: 'auto' } }, opts.author || ''),
      ),
      opts.count ? h('div', { className: 'row-meta' }, opts.count) : null,
    );
    row.addEventListener('click', () => {
      lastFocusedRow = row;
      opts.onOpen();
    });
    row.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      lastFocusedRow = row;
      opts.onOpen();
    });
    return row;
  }

  const resultText = (n: number): string => (n ? t('search_count', n) : t('no_results'));

  /** The chips, and whatever the open one found. Rebuilt on every change. */
  function renderTopics(state: 'idle' | 'loading' | 'error' = 'idle', failure = ''): void {
    if (input.value.trim()) return; // the reader has moved on to searching
    const found = openTopic ? topicCache.get(t(openTopic)) : undefined;
    announce(state === 'loading' ? t('searching') : found ? resultText(found.length) : '');
    const box = h('div');
    box.append(h('div', { className: 'search-hint' }, t('sec_browse')));

    const chips = h('div', {
      className: 'topic-row',
      attrs: { role: 'group', 'aria-label': t('sec_browse') },
    });
    for (const key of TOPIC_KEYS) {
      const on = key === openTopic;
      chips.append(
        h(
          'button',
          {
            className: 'p-mode topic-chip' + (on ? ' active' : ''),
            type: 'button',
            dataset: { act: key },
            attrs: { 'aria-pressed': String(on) },
            on: {
              click: () => {
                leaveSearch();
                openTopicNamed(key);
              },
            },
          },
          t(key),
        ),
      );
    }
    box.append(chips);

    if (state === 'loading') box.append(stateBox('loading', t('searching')));
    else if (state === 'error' && openTopic) {
      const retry = openTopic;
      box.append(
        stateBox('error', t('status_err') + failure, { onRetry: () => openTopicNamed(retry) }),
      );
    } else if (found?.length) {
      for (const p of found) {
        box.append(
          resultRow({
            id: String(p.collectionId),
            art: p.artworkUrl100,
            name: p.collectionName,
            author: p.artistName,
            count: `${p.trackCount ?? '?'} ${t('ep_count_unit', p.trackCount ?? 0)}`,
            onOpen: () => openResult(p),
          }),
        );
      }
    } else if (found) {
      box.append(stateBox('empty', t('no_results')));
    }

    keepFocus(
      list,
      () => list.replaceChildren(box),
      // Retry was pressed and is gone: its topic is what is loading.
      () => chips.querySelector<HTMLElement>('[aria-pressed="true"]') ?? input,
    );
  }

  /** Tapping the open topic closes it, so the chips are a toggle, not a mode. */
  function openTopicNamed(key: LangKey): void {
    topicAbort?.abort();
    if (openTopic === key && topicCache.has(t(key))) {
      openTopic = null;
      renderTopics();
      return;
    }
    openTopic = key;
    const term = t(key);
    if (topicCache.has(term)) {
      renderTopics();
      return;
    }
    renderTopics('loading');
    const ctrl = new AbortController();
    topicAbort = ctrl;
    const signal = ctrl.signal;
    // A request that never answers would otherwise leave "Searching…" up for good.
    let timedOut = false;
    const deadline = setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, SEARCH_DEADLINE_MS);
    void topicShows(term, signal)
      .then((rows) => {
        if (signal.aborted) return;
        topicCache.set(term, rows);
        renderTopics();
      })
      .catch((e: Error) => {
        if (signal.aborted && !timedOut) return;
        renderTopics('error', errorText(e));
      })
      .finally(() => clearTimeout(deadline));
  }

  /** What the screen shows before anything has been typed. */
  function showBrowse(): void {
    if (topicLang !== currentLang()) {
      topicLang = currentLang();
      topicCache.clear();
      openTopic = null;
    }
    // A topic that never loaded has nothing to show but its chip.
    if (openTopic && !topicCache.has(t(openTopic))) openTopicNamed(openTopic);
    else renderTopics();
  }

  /**
   * As clearing the box by hand does: a search still in flight would otherwise
   * settle later and write its empty or error state over the topic.
   */
  function leaveSearch(): void {
    input.value = '';
    searchAbort?.abort();
    idle();
  }

  /** The search box is ready again: button live, list no longer busy. */
  function idle(): void {
    btn.setAttribute('aria-disabled', 'false');
    btn.textContent = t('btn_search');
    list.setAttribute('aria-busy', 'false');
  }

  async function doSearch(): Promise<void> {
    const raw = input.value.trim();
    if (!raw) return;

    searchAbort?.abort();
    if (isUnsupportedAddress(raw)) {
      idle();
      announce('');
      list.replaceChildren(stateBox('error', t('err_address')));
      return;
    }
    // An Apple id or a feed address opens directly: nothing is searched for.
    const direct = parseDirectInput(raw);
    if (direct) {
      idle();
      announce('');
      list.replaceChildren();
      deps.openFeed(direct);
      return;
    }
    const ctrl = new AbortController();
    searchAbort = ctrl;
    const signal = ctrl.signal;
    // Bound to this search's own controller: reading `searchAbort` when the
    // timer fires would abort whichever search is running by then.
    let timedOut = false;
    const searchTimeout = setTimeout(() => {
      timedOut = true;
      ctrl.abort();
    }, SEARCH_DEADLINE_MS);

    // Not `disabled`: that would take the focus away from the button just pressed.
    btn.setAttribute('aria-disabled', 'true');
    btn.textContent = '...';
    list.setAttribute('aria-busy', 'true');
    announce(t('searching'));
    keepFocus(
      list,
      () => list.replaceChildren(stateBox('loading', t('searching'))),
      () => btn,
    );

    const podsBox = h('div');
    let podsDone = false;
    let podsErr = '';
    const settle = (): void => {
      // Replaced by a newer search, or the box was cleared: whoever did that
      // owns the screen now. The deadline is different — it is the only way a
      // request that never answers ends, and it has to leave an answer behind.
      if (signal.aborted && !timedOut) return;
      if (!podsDone) return;
      idle();
      // A failure announces itself: its box is an alert.
      announce(podsErr ? '' : resultText(podsBox.querySelectorAll('.row').length));
      if (!podsBox.hasChildNodes()) {
        list.replaceChildren(
          podsErr
            ? stateBox('error', t('status_err') + podsErr, { onRetry: () => void doSearch() })
            : stateBox('empty', t('no_results')),
        );
      }
    };
    const searching = stateBox('loading', t('searching'));
    list.replaceChildren(searching, podsBox);

    void searchPodcasts(raw, signal)
      .then((podcasts) => {
        if (signal.aborted) return;
        if (podcasts.length) {
          searching.remove();
          podsBox.append(h('div', { className: 'search-hint' }, t('sec_podcasts')));
          for (const p of podcasts) {
            podsBox.append(
              resultRow({
                id: String(p.collectionId),
                art: p.artworkUrl100,
                name: p.collectionName,
                author: p.artistName,
                count: `${p.trackCount ?? '?'} ${t('ep_count_unit', p.trackCount ?? 0)}`,
                onOpen: () => openResult(p),
              }),
            );
          }
        }
      })
      .catch((e: Error) => {
        if (e.name !== 'AbortError' || timedOut) podsErr = errorText(e);
      })
      .finally(() => {
        clearTimeout(searchTimeout);
        podsDone = true;
        settle();
      });
  }

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void doSearch();
  });
  btn.addEventListener('click', () => {
    if (btn.getAttribute('aria-disabled') !== 'true') void doSearch();
  });
  input.addEventListener('input', () => {
    if (input.value.trim()) return;
    // Cleared the box: back to the topics rather than to an empty screen. The
    // aborted search will not settle, so the button it disabled is freed here.
    searchAbort?.abort();
    idle();
    showBrowse();
  });
  // The topics are search terms in the interface language, against that
  // language's storefront, so both the labels and the results change with it.
  currentLang.subscribe(() => {
    if (!input.value.trim()) showBrowse();
  });

  const view: SearchView = {
    name: 'search',
    showTopic(key) {
      leaveSearch();
      showBrowse();
      // openTopicNamed toggles, and a second tap on the same chip closes it.
      if (openTopic !== key) openTopicNamed(key);
    },
    el,
    /**
     * Coming back from a feed lands on the row that opened it rather than the
     * search box, so the keyboard position is not lost. This used to be a
     * separate `restoreFocus()` that nothing ever called; folding it into the
     * focus target the view registry already consults makes it actually run.
     */
    focusTarget() {
      const row = lastFocusedRow?.isConnected ? lastFocusedRow : null;
      lastFocusedRow = null;
      return row ?? input;
    },
    onShow() {
      if (!input.value.trim()) showBrowse();
    },
  };
  registerView(view);
  return view;
}
