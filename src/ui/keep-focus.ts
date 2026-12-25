/**
 * Keep the keyboard where it was across a re-render.
 *
 * Every list here rebuilds its rows, and focus on a removed element drops to
 * <body>: the next Tab starts the page over. A container that marks its rows
 * with `data-key` and its controls with `data-act` gets the same control of
 * the same row back, else that control in the row that took its place.
 *
 * Not after a mouse or touch press: that shows no focus ring, and Space and
 * the arrows are expected to drive playback again, not the button just hit.
 */

let pressed = false;
document.addEventListener('pointerdown', () => (pressed = true), true);
document.addEventListener('keydown', () => (pressed = false), true);

interface Spot {
  key: string | undefined;
  action: string | undefined;
  index: number;
}

const rowsOf = (box: HTMLElement): HTMLElement[] => [
  ...box.querySelectorAll<HTMLElement>('[data-key]'),
];

function spotIn(box: HTMLElement): Spot | null {
  if (pressed) return null;
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || active === box || !box.contains(active)) return null;
  const row = active.closest<HTMLElement>('[data-key]');
  const action = active.dataset.act;
  if (!row && !action) return null;
  return {
    key: row?.dataset.key,
    action,
    index: row ? rowsOf(box).indexOf(row) : -1,
  };
}

function control(root: HTMLElement | undefined, action: string | undefined): HTMLElement | null {
  if (!root || !action) return null;
  if (root.dataset.act === action) return root;
  for (const el of root.querySelectorAll<HTMLElement>('[data-act]')) {
    if (el.dataset.act === action) return el;
  }
  return null;
}

/**
 * Run `render`, which may replace anything inside `box`, then put focus back if
 * it was in there and got lost. `fallback` is where it goes when neither the
 * row nor its control exists any more.
 */
export function keepFocus(
  box: HTMLElement,
  render: () => void,
  fallback: () => HTMLElement | null | undefined,
): void {
  const spot = spotIn(box);
  render();
  if (!spot || box.contains(document.activeElement)) return;

  let target: HTMLElement | null = null;
  if (spot.key !== undefined) {
    const rows = rowsOf(box);
    const row =
      rows.find((r) => r.dataset.key === spot.key) ?? rows[Math.min(spot.index, rows.length - 1)];
    target = control(row, spot.action) ?? control(row, 'open');
  } else {
    target = control(box, spot.action);
  }
  (target ?? fallback())?.focus({ preventScroll: true });
}
