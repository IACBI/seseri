// Unified loading / empty / error boxes for list containers.
// One visual language for every "no content" moment in the app.
import { brandMark } from './brand-mark';
import { h, icon } from './h';
import { t } from '../i18n';

export type StateKind = 'loading' | 'empty' | 'error';

export function stateBox(
  kind: StateKind,
  msg: string,
  opts: {
    /** What to do about it, in a sentence. */
    hint?: string;
    /** The way out of an empty list: one button. */
    action?: { label: string; icon: string; onPress: () => void };
    onRetry?: (() => void) | undefined;
  } = {},
): HTMLElement {
  return h(
    'div',
    {
      className: 'empty-state' + (kind === 'error' ? ' empty-state--error' : ''),
      ...(kind === 'error' ? { attrs: { role: 'alert' } } : {}),
    },
    kind === 'empty' ? brandMark(true) : null,
    h('p', {}, msg),
    opts.hint ? h('p', { className: 'empty-state-hint' }, opts.hint) : null,
    opts.action
      ? h(
          'button',
          {
            className: 'btn btn-primary',
            type: 'button',
            dataset: { act: 'action' },
            on: { click: opts.action.onPress },
          },
          icon(opts.action.icon),
          h('span', {}, opts.action.label),
        )
      : null,
    opts.onRetry
      ? h(
          'button',
          {
            className: 'btn retry-btn',
            type: 'button',
            dataset: { act: 'retry' },
            on: { click: opts.onRetry },
          },
          t('btn_retry'),
        )
      : null,
  );
}
