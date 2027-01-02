// @vitest-environment jsdom
/**
 * Going back to a list lands on the row it was left from. Arriving any other
 * way starts at the top.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { registerView, showView } from './views';

const sections = new Map<string, HTMLElement>();

function section(name: 'home' | 'podcast', html: string): HTMLElement {
  const el = document.createElement('section');
  el.tabIndex = -1; // as the shell renders them
  el.innerHTML = html;
  document.body.append(el);
  sections.set(name, el);
  registerView({ name, el });
  return el;
}

const rows = (): string =>
  '<div data-key="a"><button data-act="open">A</button></div>' +
  '<div data-key="b"><button data-act="open">B</button><button data-act="drop">x</button></div>';

const button = (key: string, act: string): HTMLElement =>
  sections.get('home')?.querySelector<HTMLElement>(`[data-key="${key}"] [data-act="${act}"]`) ??
  document.body;

beforeEach(() => {
  document.body.replaceChildren();
  section('home', rows());
  section('podcast', '<h1>Show</h1>');
  showView('podcast');
  showView('home');
  (sections.get('home') as HTMLElement).scrollTop = 420;
  button('b', 'open').focus();
});

describe('returning to a view', () => {
  it('puts the reader back where they were when it is the browser going back', () => {
    showView('podcast');
    showView('home', { back: true });
    expect(sections.get('home')?.scrollTop).toBe(420);
    expect(document.activeElement).toBe(button('b', 'open'));
  });

  it('finds the same control in a list that was drawn again meanwhile', () => {
    showView('podcast');
    (sections.get('home') as HTMLElement).innerHTML = rows();
    showView('home', { back: true });
    expect(document.activeElement).toBe(button('b', 'open'));
  });

  it('starts at the top when it was opened from the navigation', () => {
    showView('podcast');
    showView('home');
    expect(sections.get('home')?.scrollTop).toBe(0);
    expect(document.activeElement).not.toBe(button('b', 'open'));
  });
});
