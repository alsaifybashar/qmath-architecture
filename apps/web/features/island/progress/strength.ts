import type { Locale } from '../../../i18n/config';
import { islandMessages } from '../messages';

/** From this mastery on a topic is strong (ADR-0059 point 3). */
export const STRONG = 0.7;
/** Below this one it needs work, as in the adaptive module. */
export const WEAK = 0.4;

/** A strong topic has the word and no number (ADR-0063 point 6). Rounded down, so that 70 % is never shown. */
export const masteryText = (mastery: number, locale: Locale) => (mastery >= STRONG ? islandMessages(locale).strong : `${Math.floor(mastery * 100 + 1e-9)} %`);
