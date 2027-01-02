import { describe, expect, it } from 'vitest';
import { currentLang } from '../i18n';
import { fmtBytes, fmtDur, fmtTime } from './format';

describe('fmtTime', () => {
  it('formats m:ss under an hour', () => {
    expect(fmtTime(0)).toBe('0:00');
    expect(fmtTime(61)).toBe('1:01');
    expect(fmtTime(599.9)).toBe('9:59');
  });
  it('formats h:mm:ss above an hour', () => {
    expect(fmtTime(3600)).toBe('1:00:00');
    expect(fmtTime(3725)).toBe('1:02:05');
  });
  it('is defensive about junk input', () => {
    expect(fmtTime(NaN)).toBe('0:00');
    expect(fmtTime(Infinity)).toBe('0:00');
  });
});

describe('fmtDur', () => {
  it('renders minutes-only durations', () => {
    expect(fmtDur(42 * 60 * 1000)).toMatch(/^42/);
  });
  it('renders hour durations with padded minutes', () => {
    expect(fmtDur(3900 * 1000)).toMatch(/^1\D+05/);
  });
  it('renders a clip under a minute in seconds, not as zero minutes', () => {
    expect(fmtDur(45_900)).toMatch(/^45\D/);
    expect(fmtDur(60_000)).toMatch(/^1\D/);
  });
  it('returns empty for unknown duration', () => {
    expect(fmtDur(0)).toBe('');
  });
});

describe('fmtBytes', () => {
  it('writes the decimal the way the interface language does', () => {
    currentLang.set('en');
    expect(fmtBytes(1_500_000)).toBe('1.5 MB');
    expect(fmtBytes(2_340_000_000)).toBe('2.3 GB');
    currentLang.set('tr');
    expect(fmtBytes(1_500_000)).toBe('1,5 MB');
    expect(fmtBytes(12_400)).toBe('12 KB');
    expect(fmtBytes(512)).toBe('512 B');
  });
});
