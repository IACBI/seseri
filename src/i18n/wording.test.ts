import { describe, expect, it } from 'vitest';
import { LANG_CODES, loadLang } from './index';
import type { Lang, LangCode } from './types';

/**
 * What a question or a count has to say, in every language.
 *
 * "Clear all data" asked about settings and progress and then also deleted the
 * subscriptions, the queue and every download.
 */
const dicts = Object.fromEntries(
  await Promise.all(LANG_CODES.map(async (c) => [c, await loadLang(c)] as const)),
) as Record<LangCode, Lang>;

/** The stem each language uses for the five things that go. */
const LOST: Record<LangCode, RegExp[]> = {
  tr: [/abonelik/i, /kuyru/i, /indir/i, /ilerleme/i, /ayar/i],
  en: [/subscription/i, /queue/i, /download/i, /progress/i, /setting/i],
  de: [/abo/i, /warteschlange/i, /download/i, /fortschritt/i, /einstellung/i],
  fr: [/abonnement/i, /file d/i, /téléchargement/i, /progression/i, /paramètre/i],
  es: [/suscripci/i, /cola/i, /descarga/i, /progreso/i, /ajuste/i],
  ar: [/اشتراكات/, /قائمة الانتظار/, /التنزيلات/, /تقدّم/, /الإعدادات/],
  ja: [/番組/, /キュー/, /ダウンロード/, /再生位置/, /設定/],
  ru: [/подписк/i, /очередь/i, /загрузк/i, /прогресс/i, /настройк/i],
};

describe.each(LANG_CODES)('%s', (code) => {
  const d = dicts[code];

  it('names everything "clear all data" deletes', () => {
    for (const thing of LOST[code]) expect(d.confirm_clear_all).toMatch(thing);
  });

  it('does not ask "are you sure?" twice', () => {
    for (const key of [
      'confirm_clear_all',
      'confirm_clear_progress',
      'confirm_clear_progress_synced',
      'confirm_clear_downloads',
    ] as const) {
      expect(d[key]).not.toContain(d.confirm_title);
      expect(d[key]).not.toMatch(/[?？؟]/);
    }
  });

  it('tells a new listener to press the button by the name it has', () => {
    expect(d.lib_empty_subs_hint.replace(/’/g, "'")).toContain(d.sub_add);
  });
});

describe('one of something', () => {
  const KEYS = ['status_ok', 'lib_dl_total', 'opml_imported', 'storage_feeds', 'search_count'] as const;

  it.each(['en', 'de', 'fr', 'es', 'ar'] as const)('%s does not count it as many', (code) => {
    for (const key of KEYS) {
      const say = (n: number): string => dicts[code][key](n, '').replace(String(n), '').trim();
      if (code === 'fr' && key === 'storage_feeds') continue; // "flux" is both
      expect(say(1), key).not.toBe(say(5));
    }
  });

  it('agrees in English and Russian', () => {
    expect(dicts.en.s_feed_speeds_sub(1)).toBe('1 show plays at its own speed');
    expect(dicts.en.s_feed_speeds_sub(2)).toBe('2 shows play at their own speed');
    expect(dicts.ru.s_feed_speeds_sub(3)).toBe('3 подкаста со своей скоростью');
    expect(dicts.ru.storage_feeds(21, '')).toMatch(/^21 лента /);
  });

  it('follows the Arabic few and many forms', () => {
    expect([1, 2, 3, 11, 100].map((n) => dicts.ar.lib_dl_total(n, ''))).toEqual([
      'حلقة واحدة · ',
      'حلقتان · ',
      '3 حلقات · ',
      '11 حلقة · ',
      '100 حلقة · ',
    ]);
  });
});
