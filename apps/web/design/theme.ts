/** The student's theme: `light`, `dark`, or `system` (follows the device). The profile stores the same three values (profile.yaml `Theme`). */
export const THEMES = ['light', 'dark', 'system'] as const;
export type Theme = (typeof THEMES)[number];

/** Dark until every page is on the v2 tokens; then `light` (ADR-0060). */
export const DEFAULT_THEME: Theme = 'dark';

/** Read by the root layout on the server, so the first paint has the right colours without an inline script. */
export const THEME_COOKIE = 'qm-theme';

/** Anything but the three known values (missing, old, tampered) falls back to the default. */
export function parseTheme(value: string | undefined): Theme {
  return THEMES.find((t) => t === value) ?? DEFAULT_THEME;
}
