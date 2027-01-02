// @vitest-environment jsdom
/**
 * The saved look. Settings used to paint it by hand, so a change made in
 * another tab arrived in the setting and never on the page.
 */
import { beforeAll, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, setSetting, settings } from '../state/settings';
import { initAppearance } from './theme';

const style = document.documentElement.style;

beforeAll(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined }));
  settings.set({ ...DEFAULT_SETTINGS, theme: 'dark' });
  initAppearance();
});

it('follows the setting, whoever changed it', () => {
  const dark = style.getPropertyValue('--bg');
  settings.set({ ...settings(), theme: 'light', fontSize: '18px' });
  expect(style.getPropertyValue('--bg')).not.toBe(dark);
  expect(style.getPropertyValue('--player-font-size')).toBe('18px');
  settings.set({ ...settings(), theme: 'dark' });
  expect(style.getPropertyValue('--bg')).toBe(dark);
});

it('does not repaint for a setting that has nothing to do with the look', () => {
  const paint = vi.spyOn(style, 'setProperty');
  setSetting('volume', 0.4);
  expect(paint).not.toHaveBeenCalled();
});
