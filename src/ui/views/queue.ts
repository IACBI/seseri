/**
 * Queue view — the visible face of the up-next queue: ordered rows with
 * keyboard-friendly move/remove controls. Ported from the retired dropdown
 * panel (`ed59840:src/ui/queue-panel.ts`) into a full page view.
 *
 * Rows render from the queue entries themselves (title + feed name captured at
 * enqueue time) rather than looking titles up in the loaded feed: the queue
 * spans feeds now, so most entries do not belong to whatever is on screen.
 */

import { requestFromFeedId } from '../../feeds/feed-id';
import type { FeedRequest } from '../../feeds/types';
import { clearQueue, moveInQueue, queue, removeFromQueue, type QueueItem } from '../../state/queue';
import { effect } from '../../state/signals';
import { t, currentLang } from '../../i18n';
import { confirmDialog } from '../confirm';
import { stateBox } from '../states';
import { registerView, viewEl, type View } from '../views';
import { h, icon } from '../h';
import { keepFocus } from '../keep-focus';

export interface QueueViewDeps {
  /** Open the episode's show and play it. */
  playEpisode(req: FeedRequest, trackId: string): void;
}

export function initQueueView(deps: QueueViewDeps): View {
  const el = viewEl('queue');
  el.innerHTML = `
    <div class="view-inner queue-inner">
      <h1 class="view-title" data-i18n="queue_title">Çalma kuyruğu</h1>
    </div>`;
  const inner = el.querySelector<HTMLElement>('.queue-inner')!;

  const listEl = h('div', { className: 'queue-list', attrs: { role: 'list', tabindex: '-1' } });
  const emptyEl = h('div');
  const clearBtn = h('button', {
    className: 'btn btn-quiet btn-danger queue-clear',
    type: 'button',
    on: {
      // The order was put together by hand and nothing brings it back.
      click: () => void confirmDialog('confirm_clear_queue').then((ok) => ok && clearQueue()),
    },
  });
  inner.append(emptyEl, listEl, h('div', { className: 'queue-foot' }, clearBtn));

  function iconBtn(
    label: string,
    name: string,
    action: string,
    onClick: () => void,
    spent = false,
  ): HTMLButtonElement {
    const b = h('button', { className: 'icon-btn', title: label, on: { click: onClick } }, icon(name));
    b.setAttribute('aria-label', label);
    b.dataset.act = action;
    // Not `disabled`: the row just moved to the end keeps the keyboard on it.
    if (spent) b.setAttribute('aria-disabled', 'true');
    return b;
  }

  function row(item: QueueItem, i: number): HTMLElement {
    const title = item.title || t('ep_fallback', i + 1);
    const req = requestFromFeedId(item.feedId);
    const info = h(
      'div',
      { className: 'queue-info' },
      h('span', { className: 'queue-name', title, attrs: { dir: 'auto' } }, title),
      item.feedName
        ? h('span', { className: 'queue-feed', id: 'queueFeed' + i, attrs: { dir: 'auto' } }, item.feedName)
        : null,
    );
    return h(
      'div',
      {
        className: 'queue-row',
        attrs: { role: 'listitem' },
        dataset: { key: item.feedId + '\u0000' + item.trackId },
      },
      req
        ? h(
            'button',
            {
              className: 'row-open queue-open',
              type: 'button',
              dataset: { act: 'open' },
              attrs: {
                'aria-label': t('ep_open', title, i + 1, queue().length),
                ...(item.feedName ? { 'aria-describedby': 'queueFeed' + i } : {}),
              },
              on: { click: () => deps.playEpisode(req, item.trackId) },
            },
            h('span', { className: 'queue-pos' }, String(i + 1)),
            info,
          )
        : h('div', { className: 'queue-open' }, h('span', { className: 'queue-pos' }, String(i + 1)), info),
      iconBtn(t('queue_move_up'), 'ic-up', 'up', () => moveInQueue(item, -1), i === 0),
      iconBtn(t('queue_move_down'), 'ic-down', 'down', () => moveInQueue(item, 1), i === queue().length - 1),
      iconBtn(t('queue_remove'), 'ic-x', 'remove', () => removeFromQueue(item)),
    );
  }

  function render(): void {
    const q = queue();
    clearBtn.textContent = t('queue_clear');
    // Hiding the focused button would drop the keyboard to <body>.
    if (!q.length && document.activeElement === clearBtn) listEl.focus();
    clearBtn.hidden = q.length === 0;
    emptyEl.replaceChildren(
      ...(q.length ? [] : [stateBox('empty', t('queue_empty'), { hint: t('queue_empty_hint') })]),
    );
    keepFocus(
      listEl,
      () => listEl.replaceChildren(...q.map(row)),
      () => (clearBtn.hidden ? listEl : clearBtn),
    );
  }

  // Reactive: re-render on queue mutation and on language change.
  effect(() => {
    void queue();
    void currentLang();
    render();
  });

  const view: View = { name: 'queue', el };
  registerView(view);
  return view;
}
