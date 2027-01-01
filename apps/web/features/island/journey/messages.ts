import type { Locale } from '../../../i18n/config';

export interface JourneyMessages {
  heading: string;
  loading: string;
  totalXp: (xp: string) => string;
  islands: string;
  /** In place of zeros, for a student who has nothing yet. */
  start: string;
}

const MESSAGES: Record<Locale, JourneyMessages> = {
  en: {
    heading: 'How far you have come',
    loading: 'Loading how far you have come…',
    totalXp: (xp) => `${xp} XP in all`,
    islands: 'Your latest finished islands',
    start: 'This is where your islands and achievements gather. Your first lesson or solved exercise starts it.',
  },
  sv: {
    heading: 'Så långt har du kommit',
    loading: 'Laddar hur långt du har kommit…',
    totalXp: (xp) => `${xp} XP sammanlagt`,
    islands: 'Dina senaste färdiga öar',
    start: 'Här samlas dina öar och utmärkelser. Din första lektion eller lösta övning sätter igång det.',
  },
};

export const journeyMessages = (locale: Locale): JourneyMessages => MESSAGES[locale];
