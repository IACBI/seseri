// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { createLangMenu } from './lang-menu';

let trigger: HTMLButtonElement;
let list: HTMLElement;

beforeEach(() => {
  const menu = createLangMenu();
  document.body.replaceChildren(menu);
  trigger = menu.querySelector('.lang-menu-btn') as HTMLButtonElement;
  list = menu.querySelector('[role="listbox"]') as HTMLElement;
});

/** False when the press was kept from moving the focus. */
const press = (): boolean =>
  trigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));

describe('the language menu button', () => {
  it('closes the open menu and takes the focus back', () => {
    expect(press()).toBe(true);
    trigger.click();
    expect(list.hidden).toBe(false);

    // Safari would blur the list to nothing here, close it, and let the click reopen it.
    expect(press()).toBe(false);
    trigger.click();
    expect(list.hidden).toBe(true);
    expect(document.activeElement).toBe(trigger);
  });
});
