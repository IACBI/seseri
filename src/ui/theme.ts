import type { LangKey } from '../i18n/types';
import type { Settings, ThemeName } from '../state/settings';
import { settings } from '../state/settings';

type ResolvedTheme = Exclude<ThemeName, 'auto'>;

/** "Sinyal" surfaces — dark values MUST equal the tokens.css :root defaults
 *  (theme.test.ts guards the parity so there is no pre-hydration flash). */
const THEME_VALUES: Record<ResolvedTheme, string[]> = {
  //       --bg       --bg2      --surface  --surface2 --border   --border2  --text     --text2    --text3    --border-ui
  // --border-ui is the control boundary (inputs, toggle track, range track):
  // >=3:1 against bg, bg2, surface and surface2 (WCAG 1.4.11); --border and
  // --border2 stay decorative.
  // Every text step clears 4.5:1 on all four surfaces (theme.test.ts).
  // "Kor" — ember charcoal, warming as it steps up.
  dark: ['#171310', '#1e1915', '#272019', '#322921', '#3b3027', '#54463a', '#f7f1e6', '#cdc1af', '#a6987f', '#87775f'],
  // "Gece" — true black and neutral greys: on a panel whose black is off, the
  // warm cast of "Kor" reads as dirt, and lines do the work of the steps.
  oled: ['#000000', '#0b0b0c', '#141416', '#1e1e21', '#26262a', '#3c3c42', '#f4f2ee', '#c0bdb6', '#98948c', '#74716b'],
  // "Gündüz" — paper on a darker desk, brown ink.
  light: ['#f5f0e6', '#ebe4d6', '#fffdf9', '#f0eadd', '#ddd4c2', '#c9bea8', '#221a11', '#584c3a', '#665a46', '#877a62'],
};
const THEME_KEYS = [
  '--bg', '--bg2', '--surface', '--surface2', '--border', '--border2', '--text', '--text2', '--text3', '--border-ui',
];

/** The user-pickable accent set — amber "dial glow" is the identity default. */
export const ACCENT_SWATCHES: ReadonlyArray<{ hex: string; name: LangKey }> = [
  { hex: '#f2a33c', name: 'color_amber' },
  { hex: '#e07a4f', name: 'color_copper' },
  { hex: '#e0584f', name: 'color_red' },
  { hex: '#58b283', name: 'color_moss' },
  { hex: '#3fa8a0', name: 'color_teal' },
  { hex: '#5c8fd6', name: 'color_sky' },
  { hex: '#a98fd6', name: 'color_lilac' },
];

/** Pre-4.0 saved accents → their nearest Sinyal equivalent (UI-only remap, so
 *  the frozen settings storage keeps its legacy value untouched). */
const LEGACY_ACCENT_MAP: Record<string, string> = {
  '#8b7cf6': '#f2a33c', // violet (old default) → amber (new default)
  '#5b8af5': '#5c8fd6', // blue → sky
  '#43d49a': '#58b283', // green → moss
  '#f06a6a': '#e0584f', // red → signal red
  '#e6bb4f': '#f2a33c', // amber → amber
  '#f5845b': '#e07a4f', // coral → copper
  '#34d8e0': '#3fa8a0', // cyan → teal
};

/** Resolve a stored accent (possibly pre-4.0) to the hex actually painted. */
export function normalizeAccent(stored: string): string {
  return LEGACY_ACCENT_MAP[stored.toLowerCase()] ?? stored;
}

const prefersLight =
  typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: light)') : null;

/** The theme actually painted ('auto' resolved against the OS preference). */
function resolveTheme(theme: ThemeName): ResolvedTheme {
  if (theme === 'auto') return prefersLight?.matches ? 'light' : 'dark';
  return theme in THEME_VALUES ? theme : 'dark';
}

// OS theme flips repaint immediately while the setting is 'auto'
prefersLight?.addEventListener('change', () => {
  if (settings().theme === 'auto') applyTheme('auto');
});

function applyTheme(theme: ThemeName): void {
  const resolved = resolveTheme(theme);
  const vals = THEME_VALUES[resolved];
  const root = document.documentElement;
  THEME_KEYS.forEach((k, i) => root.style.setProperty(k, vals[i] ?? ''));
  root.classList.remove('theme-dark', 'theme-light', 'theme-oled');
  root.classList.add('theme-' + resolved);
  // Keep the browser chrome (address/status bar) in sync
  const metaTheme = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (metaTheme && vals[0]) metaTheme.content = vals[0];
  // accent-soft / accent-text depend on the theme
  applyAccent(settings().accentColor);
}

/**
 * Paint the saved look, and again whenever it changes: from Settings here, or
 * from another tab, which used to leave this one in the old theme.
 */
export function initAppearance(): void {
  let painted = '';
  const paint = (s: Settings): void => {
    const look = [s.theme, s.accentColor, s.fontSize, s.rowHeight].join();
    if (look === painted) return; // the volume slider writes settings at pointer rate
    painted = look;
    applyTheme(s.theme);
    document.documentElement.style.setProperty('--player-font-size', s.fontSize);
    document.documentElement.style.setProperty('--list-row-height', s.rowHeight);
  };
  settings.subscribe(paint);
  paint(settings());
}

function channels(hex: string): [number, number, number] {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}

function toHex(rgb: readonly number[]): string {
  return '#' + rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
}

/** WCAG 2.x relative luminance of a #rrggbb colour. */
function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two #rrggbb colours (1-21). */
export function contrast(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const INK_DARK = '#1a1510';
const INK_LIGHT = '#ffffff';

/** Text colour for content on a filled accent: whichever of the dark ink and
 *  white has the higher real contrast. A luma threshold picked white for
 *  Copper/Moss/Teal/Sky at 2.6-3.7:1. */
export function accentTextFor(accent: string): string {
  return contrast(accent, INK_DARK) >= contrast(accent, INK_LIGHT) ? INK_DARK : INK_LIGHT;
}

/** One of the injected theme tokens (e.g. '--border-ui') for a resolved theme. */
export function themeToken(theme: ResolvedTheme, key: string): string | undefined {
  return THEME_VALUES[theme][THEME_KEYS.indexOf(key)];
}

/** Every surface accent-coloured text can land on in a theme. */
export function themeSurfaces(theme: ResolvedTheme): string[] {
  return THEME_VALUES[theme].slice(0, 4);
}

/**
 * Opacity of the accent wash (`--accent-soft`): the highlight behind the active
 * tab, chip and playing row. Stronger on light so it still shows on white.
 */
function accentSoftAlpha(theme: ResolvedTheme): number {
  return theme === 'light' ? 0.14 : 0.1;
}

/**
 * Every surface with the accent wash laid over it. Ink sits on these as often
 * as on a bare surface — the active chip, the playing row, the active
 * sidebar item — and the wash is the darker of the two on light.
 */
export function washedSurfaces(accent: string, theme: ResolvedTheme): string[] {
  const a = accentSoftAlpha(theme);
  const top = channels(accent);
  return themeSurfaces(theme).map((surface) =>
    toHex(channels(surface).map((v, i) => v + ((top[i] as number) - v) * a)),
  );
}

// A hair above 4.5 so browser rounding cannot dip under AA.
const INK_TARGET = 4.6;

/**
 * The accent as it may be used for text, links and focus rings: the accent
 * itself where it already clears AA on every surface (dark, OLED), otherwise
 * pushed toward white (dark themes) or black (light) until it does — on the
 * bare surfaces and on the accent wash behind an active chip or row. Fills keep
 * the pure --accent; only thin strokes and glyphs use this.
 */
export function accentInkFor(accent: string, theme: ResolvedTheme): string {
  const surfaces = [...themeSurfaces(theme), ...washedSurfaces(accent, theme)];
  const worst = (c: string): number => Math.min(...surfaces.map((x) => contrast(c, x)));
  const toward = theme === 'light' ? 0 : 255;
  const base = channels(accent);
  for (let step = 0; step <= 20; step++) {
    const k = step / 20;
    const c = toHex(base.map((v) => v + (toward - v) * k));
    if (worst(c) >= INK_TARGET) return c;
  }
  return toHex([toward, toward, toward]);
}

/**
 * The accent as a held button shows it. The label's ink was chosen against the
 * accent itself and has to stay readable on this as well: at a flat 78% "Search"
 * fell to 3.5:1 on Signal Red and 3.9:1 on Sky. So it is eased back toward the
 * accent until the ink clears AA; accents that already do keep the full depth.
 */
export function accentPressFor(accent: string, ink: string): string {
  const base = channels(accent);
  for (let step = 0; step <= 20; step++) {
    const k = 0.78 + 0.22 * (step / 20);
    const end = toHex(base.map((v) => v * k));
    if (contrast(end, ink) >= INK_TARGET) return end;
  }
  return toHex(base);
}

function applyAccent(stored: string): void {
  const c = normalizeAccent(stored);
  const r = parseInt(c.slice(1, 3), 16);
  const g = parseInt(c.slice(3, 5), 16);
  const b = parseInt(c.slice(5, 7), 16);
  const root = document.documentElement;

  root.style.setProperty('--accent', c);
  const ink = accentTextFor(c);
  root.style.setProperty('--accent-press', accentPressFor(c, ink));
  // Soft row highlight: stronger in light theme so it stays visible on white
  root.style.setProperty(
    '--accent-soft',
    `rgba(${r},${g},${b},${accentSoftAlpha(resolveTheme(settings().theme))})`,
  );
  root.style.setProperty('--accent-text', ink);
  root.style.setProperty('--accent-ink', accentInkFor(c, resolveTheme(settings().theme)));
}
