import type { Locale } from '../../i18n/config';

export interface MistakesMessages {
  title: string;
  intro: string;
  none: string;
  notHere: string;
  more: string;
  end: string;
}

const MESSAGES: Record<Locale, MistakesMessages> = {
  en: {
    title: 'My mistakes',
    intro: 'The exercises where your latest graded answer was wrong. Once you get one right, it is gone the next time you open this page. Repeating an exercise does not change your mastery, but it counts as review of its topic.',
    none: 'You have no mistakes to go through.',
    notHere: 'Your latest mistakes are in exercises that are no longer available. You can look for older ones.',
    more: 'Show older mistakes',
    end: 'There are no older mistakes.',
  },
  sv: {
    title: 'Mina misstag',
    intro: 'Övningarna där ditt senaste rättade svar var fel. När du har svarat rätt på en är den borta nästa gång du öppnar sidan. Att göra om en övning ändrar inte hur mycket du behärskar, men det räknas som repetition av ämnet.',
    none: 'Du har inga misstag att gå igenom.',
    notHere: 'Dina senaste misstag finns i övningar som inte längre är tillgängliga. Du kan leta efter äldre.',
    more: 'Visa äldre misstag',
    end: 'Det finns inga äldre misstag.',
  },
};

export const mistakesMessages = (locale: Locale): MistakesMessages => MESSAGES[locale];
