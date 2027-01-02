/** The five bars of the brand mark as a node; `icons.ts` has them as markup. */

import { h } from './h';

/** `silent` levels them out: nothing playing, nothing here yet. */
export function brandMark(silent = false): HTMLElement {
  return h(
    'span',
    { className: 'sig-mark' + (silent ? ' is-silent' : ''), attrs: { 'aria-hidden': 'true' } },
    ...Array.from({ length: 5 }, () => h('i')),
  );
}
