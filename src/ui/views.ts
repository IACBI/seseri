/**
 * View registry — one shell, class/hidden-switched views. Each view module
 * registers itself once; showView() handles visibility, the enter animation,
 * body state classes and keyboard-focus hand-off.
 */

import { must } from './shell';

export type ViewName = 'home' | 'search' | 'library' | 'podcast' | 'queue' | 'settings';

export interface View {
  name: ViewName;
  /** The static `#view-…` section this view rendered itself into. */
  el: HTMLElement;
  /** Called after the view becomes visible. */
  onShow?(): void;
  /** Called before the view is hidden. */
  onHide?(): void;
  /** Preferred keyboard landing point when navigation moves focus. */
  focusTarget?(): HTMLElement | null;
}

const views = new Map<ViewName, View>();
const changeListeners = new Set<(name: ViewName) => void>();
let current: ViewName | null = null;

/** Where the reader was in a view when they left it. */
interface Place {
  top: number;
  focus: HTMLElement | null;
}
const places = new Map<ViewName, Place>();

function placeIn(view: View): Place {
  const active = document.activeElement;
  return {
    top: view.el.scrollTop,
    focus: active instanceof HTMLElement && view.el.contains(active) ? active : null,
  };
}

/** The control the reader left from, or the one that replaced it in a re-rendered list. */
function sameControl(view: View, left: HTMLElement | null): HTMLElement | null {
  if (!left || left.isConnected) return left;
  const key = left.closest<HTMLElement>('[data-key]')?.dataset.key;
  if (key === undefined) return null;
  for (const row of view.el.querySelectorAll<HTMLElement>('[data-key]')) {
    if (row.dataset.key !== key) continue;
    const controls = [row, ...row.querySelectorAll<HTMLElement>('[data-act]')];
    return controls.find((c) => c.dataset.act === left.dataset.act) ?? null;
  }
  return null;
}

export function viewEl(name: ViewName): HTMLElement {
  return must('view-' + name);
}

export function registerView(view: View): void {
  views.set(view.name, view);
}

/** Subscribe to view changes (nav active state, analytics-free). */
export function onViewChange(fn: (name: ViewName) => void): () => void {
  changeListeners.add(fn);
  return () => changeListeners.delete(fn);
}

export interface ShowOptions {
  /** Move keyboard focus into the view (default true — pass false on cold deep links). */
  focus?: boolean;
  /** Going back to it: land where the reader was rather than at the top. */
  back?: boolean;
}

export function showView(name: ViewName, opts: ShowOptions = {}): void {
  const next = views.get(name);
  if (!next) throw new Error(`view "${name}" not registered`);
  if (current === name) {
    next.onShow?.();
    return;
  }
  const prev = current ? views.get(current) : null;
  if (prev) {
    places.set(prev.name, placeIn(prev));
    prev.onHide?.();
    prev.el.hidden = true;
  }
  current = name;

  // Body state: views style against data-view; feed-open keeps the legacy
  // playback-shortcut / layout contract for the podcast view.
  document.body.dataset.view = name;
  document.body.classList.toggle('feed-open', name === 'podcast');

  next.el.hidden = false;
  next.el.classList.remove('view-enter');
  void next.el.offsetWidth; // restart the enter animation
  next.el.classList.add('view-enter');
  const place = opts.back ? places.get(name) : undefined;
  next.el.scrollTop = 0;
  next.onShow?.();
  if (place) next.el.scrollTop = place.top;

  if (opts.focus !== false) {
    const target = sameControl(next, place?.focus ?? null) ?? next.focusTarget?.() ?? next.el;
    target.focus({ preventScroll: true });
  }

  for (const fn of [...changeListeners]) fn(name);
}
