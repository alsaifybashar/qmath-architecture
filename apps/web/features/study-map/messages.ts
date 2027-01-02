import type { GamificationComponents } from '@qmath/contracts/api';
import type { Locale } from '../../i18n/config';

export type Campus = GamificationComponents['schemas']['Campus'];

export interface StudyMapMessages {
  heading: string;
  /** In place of a number. */
  fewer: string;
  others: string;
  loading: string;
  failed: string;
  campus: Record<Campus, string>;
  dots: string;
  noDots: string;
  share: string;
  shareHint: string;
  shareHeading: string;
  shareSaved: string;
  shareFailed: string;
  shareUnknown: string;
  expand: string;
  you: string;
  pause: string;
}

const MESSAGES: Record<Locale, StudyMapMessages> = {
  en: {
    heading: 'Studying now',
    fewer: 'Fewer than 10',
    others: 'others are studying this course now',
    loading: 'Counting …',
    failed: 'We cannot count the others right now.',
    campus: { liu: 'Linköping University', kth: 'KTH, Stockholm' },
    dots: 'The map shows Linköping University. Each dot is one counted student; some are outside the picture. Where the dots walk is made up.',
    noDots: 'The map shows Linköping University. Dots for others appear when at least 10 students there are counted.',
      share: 'Count me at my university when I am on a university network',
    shareHint: 'Others see only a rounded number for the university, never you. We work out the university from your IP address and do not save the address.',
      shareHeading: 'Your place on the study map',
    shareSaved: 'Saved.',
    shareFailed: 'Your choice was not saved. Try again.',
    shareUnknown: 'We cannot read your choice right now. Reload the page to try again.',
    expand: 'Large map',
    you: 'You',
    pause: 'Pause the movement',
  },
  sv: {
    heading: 'Pluggar nu',
    fewer: 'Färre än 10',
    others: 'andra pluggar den här kursen nu',
    loading: 'Räknar …',
    failed: 'Vi kan inte räkna de andra just nu.',
    campus: { liu: 'Linköpings universitet', kth: 'KTH, Stockholm' },
    dots: 'Kartan visar Linköpings universitet. Varje prick är en student som räknas med; några är utanför bilden. Var prickarna går är påhittat.',
    noDots: 'Kartan visar Linköpings universitet. Prickar för andra syns när minst 10 studenter där räknas med.',
      share: 'Räkna med mig vid mitt universitet när jag är på ett universitets nätverk',
    shareHint: 'Andra ser bara ett avrundat antal för universitetet, aldrig dig. Vi tar reda på universitetet från din IP-adress och sparar inte adressen.',
      shareHeading: 'Din plats på pluggkartan',
    shareSaved: 'Sparat.',
    shareFailed: 'Ditt val sparades inte. Försök igen.',
    shareUnknown: 'Vi kan inte läsa ditt val just nu. Ladda om sidan för att försöka igen.',
    expand: 'Stor karta',
    you: 'Du',
    pause: 'Pausa rörelsen',
  },
};

export const studyMapMessages = (locale: Locale) => MESSAGES[locale];
