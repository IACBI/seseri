import { afterEach, describe, expect, it, vi } from 'vitest';
import { currentLang, detectLang, t } from './index';
import en from './langs/en';

const browser = (languages: readonly string[] | undefined, language = languages?.[0]): void => {
  vi.stubGlobal('navigator', { languages, language });
};

afterEach(() => vi.unstubAllGlobals());

describe('the language of a first visit', () => {
  it.each([
    [['tr-TR', 'en-US'], 'tr'],
    [['de'], 'de'],
    [['pt-BR'], 'en'], // not one of ours: English, which more people read than Turkish
    [['zh-CN', 'zh'], 'en'],
    [['it-IT', 'fr-FR', 'en'], 'fr'], // the first of the listener's own that we have
    [['EN-gb'], 'en'],
    [['arn', 'es-CL'], 'es'], // Mapudungun is not Arabic
    [[], 'en'],
  ])('%j opens in %s', (languages, expected) => {
    browser(languages);
    expect(detectLang()).toBe(expected);
  });

  it('goes by the one language an old browser reports', () => {
    browser(undefined, 'ja-JP');
    expect(detectLang()).toBe('ja');
  });

  it('is English until the listener’s own has loaded, or if it cannot', () => {
    expect(currentLang()).toBe('en');
    expect(t('nav_home')).toBe(en.nav_home);
  });
});
