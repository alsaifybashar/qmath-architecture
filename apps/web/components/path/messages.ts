import type { Locale } from '../../i18n/config';

export interface PathMessages {
  chapter: (n: number, total: number) => string;
  allLessons: string;
  start: string;
  /** Read after a lesson's title. */
  done: string;
  notDone: string;
  upNext: (title: string) => string;
  /** The lessons came, the student's progress did not. */
  progressDown: string;
  /** Lessons are left, but none that the student can open. */
  blocked: string;
  loading: string;
  choose: string;
  noCourses: string;
  failed: string;
  toCourses: string;
}

const MESSAGES: Record<Locale, PathMessages> = {
  en: {
    chapter: (n, total) => `Chapter ${n} of ${total}`,
    allLessons: 'All lessons',
    start: 'Start',
    done: 'done',
    notDone: 'not done yet',
    upNext: (title) => `Up next: ${title}`,
    progressDown: 'We can’t show which lessons you have done right now. You can still open every lesson.',
    blocked: 'Your next lesson can’t be opened right now. Practise what you know, or choose another course.',
    loading: 'Loading your lessons…',
    choose: 'Choose a course',
    noCourses: 'The first courses are on their way.',
    failed: 'Your lessons could not be loaded',
    toCourses: 'All courses',
  },
  sv: {
    chapter: (n, total) => `Kapitel ${n} av ${total}`,
    allLessons: 'Alla lektioner',
    start: 'Börja',
    done: 'klar',
    notDone: 'inte klar än',
    upNext: (title) => `Sedan: ${title}`,
    progressDown: 'Vi kan inte visa vilka lektioner du är klar med just nu. Du kan ändå öppna alla lektioner.',
    blocked: 'Din nästa lektion går inte att öppna just nu. Öva på det du kan eller välj en annan kurs.',
    loading: 'Laddar dina lektioner…',
    choose: 'Välj en kurs',
    noCourses: 'De första kurserna är på väg.',
    failed: 'Dina lektioner kunde inte laddas',
    toCourses: 'Alla kurser',
  },
};

export const pathMessages = (locale: Locale): PathMessages => MESSAGES[locale];
