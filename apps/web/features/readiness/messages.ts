import type { Locale } from '../../i18n/config';
import type { Status } from './api';

export interface ReadinessMessages {
  heading: string;
  daysLeft: (n: number) => string;
  noExam: string;
  addExam: string;
  whichCourse: string;
  course: string;
  changeCourse: string;
  showTopics: string;
  saveFailed: string;
  startWith: string;
  status: Record<Status, string>;
  moreTopics: (n: number) => string;
  topicsUnavailable: string;
  examUnavailable: string;
}

const MESSAGES: Record<Locale, ReadinessMessages> = {
  en: {
    heading: 'Exam readiness',
    daysLeft: (n) => (n === 0 ? 'Your exam is today' : n === 1 ? 'day left' : 'days left'),
    noExam: 'You have no upcoming exam date. Add an item of the type “Exam date” in your planner to see what to practise first.',
    addExam: 'Add an exam date',
    whichCourse: 'Choose the course of this exam to see what to practise first.',
    course: 'Course',
    changeCourse: 'Change course',
    showTopics: 'Show topics',
    saveFailed: 'The course was not saved. Try again.',
    startWith: 'Start with the topic at the top.',
    status: { practice: 'Needs practice', new: 'Not started', strong: 'Strong' },
    moreTopics: (n) => (n === 1 ? '1 more topic' : `${n} more topics`),
    topicsUnavailable: 'We cannot show the topics of this course right now.',
    examUnavailable: 'Your exam date is not available right now.',
  },
  sv: {
    heading: 'Inför provet',
    daysLeft: (n) => (n === 0 ? 'Provet är i dag' : n === 1 ? 'dag kvar' : 'dagar kvar'),
    noExam: 'Du har inget kommande provdatum. Lägg till ”Provdatum” i din planering för att se vad du ska öva på först.',
    addExam: 'Lägg till ett provdatum',
    whichCourse: 'Välj vilken kurs provet gäller för att se vad du ska öva på först.',
    course: 'Kurs',
    changeCourse: 'Byt kurs',
    showTopics: 'Visa ämnen',
    saveFailed: 'Kursen sparades inte. Försök igen.',
    startWith: 'Börja med ämnet överst.',
    status: { practice: 'Behöver övas', new: 'Inte påbörjat', strong: 'Starkt' },
    moreTopics: (n) => (n === 1 ? '1 ämne till' : `${n} ämnen till`),
    topicsUnavailable: 'Vi kan inte visa kursens ämnen just nu.',
    examUnavailable: 'Ditt provdatum är inte tillgängligt just nu.',
  },
};

export function readinessMessages(locale: Locale): ReadinessMessages {
  return MESSAGES[locale];
}
