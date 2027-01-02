// @vitest-environment jsdom
/** Which key presses the app may take for itself. */
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, setSetting, settings } from '../state/settings';
import { shortcutsApply } from './shortcuts';

/** Press `key` on the element and report what the app would make of it. */
function pressOn(el: HTMLElement, prevented = false): boolean {
  let applies = false;
  const listener = (e: KeyboardEvent): void => void (applies = shortcutsApply(e));
  document.addEventListener('keydown', listener);
  if (prevented) el.addEventListener('keydown', (e) => e.preventDefault());
  el.dispatchEvent(new KeyboardEvent('keydown', { key: '[', bubbles: true, cancelable: true }));
  document.removeEventListener('keydown', listener);
  return applies;
}

const add = <K extends keyof HTMLElementTagNameMap>(tag: K): HTMLElementTagNameMap[K] =>
  document.body.appendChild(document.createElement(tag));

beforeEach(() => {
  document.body.replaceChildren();
  settings.set({ ...DEFAULT_SETTINGS });
});

describe('shortcutsApply', () => {
  it('is on by default, on the page and on a button', () => {
    expect(pressOn(document.body)).toBe(true);
    expect(pressOn(add('button'))).toBe(true);
  });

  it('is off everywhere once the listener has switched shortcuts off', () => {
    setSetting('keyShortcuts', false);
    expect(pressOn(document.body)).toBe(false);
  });

  it.each(['input', 'select', 'textarea'] as const)('leaves a %s to its own keys', (tag) => {
    expect(pressOn(add(tag))).toBe(false);
  });

  it('leaves a key that something nearer has taken', () => {
    expect(pressOn(add('button'), true)).toBe(false);
  });

  it('is off behind a dialog', () => {
    add('dialog').setAttribute('open', '');
    expect(pressOn(document.body)).toBe(false);
  });
});
