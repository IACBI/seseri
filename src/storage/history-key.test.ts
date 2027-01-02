import { describe, expect, it } from 'vitest';
import { historyKey, plainId } from './history-key';

const SHOW = 'rss:https://feeds.example.com/show';

describe('historyKey', () => {
  it.each([
    ['an address', 'https://example.com/?p=42'],
    ['a tag URI', 'tag:soundcloud,2010:tracks/123456'],
    ["Apple's number", '1000654321987'],
    ['a UUID', 'b9f5c1de-4a51-4c5e-9a59-0d4f0f5f7c11'],
    ['a UUID with a prefix', 'prx_96_b9f5c1de-4a51-4c5e-9a59-0d4f0f5f7c11'],
    ['a long hash', '5f2b9c0d7e1a4b3c8d6e9f00'],
  ])('leaves %s as it is, whichever way the show is followed', (_what, id) => {
    expect(historyKey(id, SHOW)).toBe(id);
    expect(historyKey(id, '777000111')).toBe(id);
  });

  it.each([
    ['a number', '1'],
    ['a counter', 'episode-12'],
    ['a date', '20240101'],
    ['a date and time', '20240101060000'],
    ['a path', '/?p=42'],
    ['a word of hex letters', 'decade'],
    ['twenty-four digits', '202401010600002024010106'],
  ])('puts the show on %s', (_what, id) => {
    const key = historyKey(id, SHOW);
    expect(key).not.toBe(id);
    expect(key).not.toBe(historyKey(id, 'rss:https://feeds.example.com/other'));
    expect(plainId(key)).toBe(id);
  });

  it('cannot be made to spell the key of another show', () => {
    const victim = historyKey('1', SHOW);
    expect(historyKey(victim, 'rss:https://evil.example.com/feed')).not.toBe(victim);
  });

  it('has nothing to add without a show or an id', () => {
    expect(historyKey('1', '')).toBe('1');
    expect(historyKey('', SHOW)).toBe('');
  });
});
