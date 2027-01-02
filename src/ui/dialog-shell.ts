/**
 * What every dialog of the app shares: one look, an animated way in and out,
 * and Esc or a press on the backdrop meaning "never mind". The native <dialog>
 * brings the focus trap and hands focus back to the opener on close.
 */

import { h } from './h';

/** Length of the closing animation (`.confirm-dialog` in overlays.css). */
const CLOSE_MS = 180;

export interface DialogShell {
  el: HTMLDialogElement;
  /** Show it, ending a close still in progress, with the focus on `focus`. */
  open(focus: HTMLElement): void;
  /** Animate it away. `closed` runs once it is gone and focus is back. */
  close(closed?: () => void): void;
}

export function dialogShell(
  opts: {
    className?: string;
    /** Id of the element that names it, and of the one that describes it. */
    labelledBy: string;
    describedBy?: string;
    onDismiss(): void;
  },
  ...content: Node[]
): DialogShell {
  const el = h(
    'dialog',
    {
      className: 'confirm-dialog' + (opts.className ? ' ' + opts.className : ''),
      attrs: {
        'aria-labelledby': opts.labelledBy,
        ...(opts.describedBy ? { 'aria-describedby': opts.describedBy } : {}),
      },
    },
    ...content,
  );
  el.addEventListener('cancel', (e) => {
    e.preventDefault(); // Esc closes it, but not without the animation
    opts.onDismiss();
  });
  el.addEventListener('click', (e) => {
    const r = el.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) {
      opts.onDismiss();
    }
  });
  document.body.append(el);

  /** Ends the closing animation at once; null when nothing is closing. */
  let finish: (() => void) | null = null;

  return {
    el,
    open(focus) {
      finish?.();
      if (!el.open) el.showModal();
      requestAnimationFrame(() => el.classList.add('open'));
      focus.focus();
    },
    close(closed) {
      if (!el.open || finish) return;
      el.classList.remove('open');
      const end = (): void => {
        clearTimeout(timer);
        finish = null;
        el.close();
        closed?.();
      };
      const timer = setTimeout(end, CLOSE_MS);
      finish = end;
    },
  };
}
