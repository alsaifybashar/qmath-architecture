import type { Locale } from '../../../i18n/config';
import { addDays, dayFormat } from '../../island/progress/days';
import { stockholmDate } from '../../practice/review-set';

export interface ActiveMessages {
  label: string;
  lessons: (done: number, total: number) => string;
  strong: (strong: number, total: number) => string;
  /** The two stand on one line, or one of them alone. */
  next: string;
  studied: (day: string) => string;
  today: string;
  yesterday: string;
  start: string;
  continue: string;
  toCourse: string;
  showLessons: string;
  more: (n: number) => string;
  finished: string;
  /** While the progress of this course is late, and when it does not come. One line in a narrow card. */
  noProgress: string;
  /** Over the choice of courses, when nobody can say which are started, or not yet. */
  unknown: string;
}

const MESSAGES: Record<Locale, ActiveMessages> = {
  en: {
    label: 'Your active courses',
    lessons: (done, total) => `${done} of ${total} ${total === 1 ? 'lesson' : 'lessons'}`,
    strong: (n, total) => (n ? `You’ve mastered ${n} of ${total} ${total === 1 ? 'topic' : 'topics'}` : `0 of ${total} ${total === 1 ? 'topic' : 'topics'} mastered – yet`),
    next: 'Next lesson',
    studied: (day) => `studied ${day}`,
    today: 'today',
    yesterday: 'yesterday',
    start: 'Start',
    continue: 'Continue',
    toCourse: 'Open the course',
    showLessons: 'Show lessons',
    more: (n) => `${n} more active ${n === 1 ? 'course' : 'courses'}`,
    finished: 'You have finished this course. Choose the next one.',
    noProgress: 'Progress cannot be shown now',
    unknown: 'Your progress cannot be shown right now. Nothing is lost.',
  },
  sv: {
    label: 'Dina aktiva kurser',
    lessons: (done, total) => `${done} av ${total} ${total === 1 ? 'lektion' : 'lektioner'}`,
    strong: (n, total) => `Du behärskar ${n} av ${total} ${total === 1 ? 'ämne' : 'ämnen'}${n ? '' : ' – ännu'}`,
    next: 'Nästa lektion',
    studied: (day) => `pluggade ${day}`,
    today: 'i dag',
    yesterday: 'i går',
    start: 'Börja',
    continue: 'Fortsätt',
    toCourse: 'Öppna kursen',
    showLessons: 'Visa lektioner',
    more: (n) => `${n} ${n === 1 ? 'aktiv kurs' : 'aktiva kurser'} till`,
    finished: 'Du är klar med kursen. Välj nästa.',
    noProgress: 'Framstegen kan inte visas nu',
    unknown: 'Dina framsteg kan inte visas just nu. Inget har gått förlorat.',
  },
};

export const activeMessages = (locale: Locale): ActiveMessages => MESSAGES[locale];

/** The day of a time in words, in Swedish time. */
export function dayText(at: string, locale: Locale, now = Date.now()): string {
  const [day, today] = [stockholmDate(at), stockholmDate(now)];
  if (day === today) return activeMessages(locale).today;
  return day === addDays(today, -1) ? activeMessages(locale).yesterday : dayFormat(locale, { dateStyle: 'medium' })(day);
}
