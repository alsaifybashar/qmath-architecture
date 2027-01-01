import type { Locale } from '../../../i18n/config';
import type { Addition } from '../layout';

export interface HeroMessages {
  pause: string;
  /** What a level adds, to put after "Level 5 adds" or "New:". */
  adds: (what: readonly Addition[]) => string;
  levelUp: (level: number) => string;
  whatIsNew: (adds: string) => string;
}

const listed = (locale: Locale, words: Record<Addition, string>) => (what: readonly Addition[]) => new Intl.ListFormat(locale).format(what.map((a) => words[a]));

const MESSAGES: Record<Locale, HeroMessages> = {
  en: {
    pause: 'Pause the movement',
    adds: listed('en', {
      camp: 'a tent with a campfire',
      cabin: 'a small cabin',
      dock: 'a dock with a boat',
      mill: 'a windmill',
      lighthouse: 'a lighthouse',
      bigger: 'a bigger house and more trees',
    }),
    levelUp: (level) => `Level ${level}`,
    whatIsNew: (adds) => `New: ${adds}`,
  },
  sv: {
    pause: 'Pausa rörelsen',
    adds: listed('sv', {
      camp: 'ett tält med en lägereld',
      cabin: 'en liten stuga',
      dock: 'en brygga med en båt',
      mill: 'en väderkvarn',
      lighthouse: 'en fyr',
      bigger: 'ett större hus och fler träd',
    }),
    levelUp: (level) => `Nivå ${level}`,
    whatIsNew: (adds) => `Nytt: ${adds}`,
  },
};

export const heroMessages = (locale: Locale): HeroMessages => MESSAGES[locale];
