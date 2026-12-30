import type { Locale } from '../../../i18n/config';
import { islandMessages } from '../messages';

/** From this mastery on a topic is strong (ADR-0059 point 3). */
export const STRONG = 0.7;
/** Below this one it needs work, as in the adaptive module. */
export const WEAK = 0.4;

/** In percent. Rounded down, so that 70 % always means strong. */
export const masteryPercent = (mastery: number) => Math.floor(mastery * 100 + 1e-9);

/** A strong topic has the word and no number (ADR-0063 point 6). */
export const masteryText = (mastery: number, locale: Locale) => (mastery >= STRONG ? islandMessages(locale).strong : `${masteryPercent(mastery)} %`);
