import type { Locale } from '../../i18n/config';

export interface LessonMessages {
  coursesHeading: string;
  continueHeading: string;
  allCourses: string;
  noCourses: string;
  premiumBadge: string;
  loading: string;
  loadFailed: string;
  premiumRequired: string;
  /** premiumRequired while billing is off: nothing to upgrade to yet. */
  unavailable: string;
  notFound: string;
  courseNotFound: string;
  courseEmpty: string;
  otherCourses: string;
  backToCourses: string;
  backToCourse: string;
  practise: string;
  chapters: string;
  /** The list of a lesson's headings. */
  contents: string;
  askTutor: string;
  /** Above the links to sections of textbooks; `language` is its name when they are in another one than the page. */
  readInBook: (language: string | undefined) => string;
  /** The section with questions from the lessons before this one. */
  earlier: string;
  earlierNote: string;
  fromLesson: (title: string) => string;
  nextLesson: (title: string) => string;
  lessonCount: (total: number) => string;
  lessonsDone: (done: number, total: number) => string;
  /** The tick in an outline, read after the lesson's title. */
  done: string;
  markDone: string;
  saving: string;
  lessonDone: string;
  saved: (done: number, total: number) => string;
  saveFailed: string;
  saveLater: string;
  saveKept: string;
  saveMaintenance: string;
  saveSignedOut: string;
}

const MESSAGES: Record<Locale, LessonMessages> = {
  en: {
    coursesHeading: 'Courses',
    continueHeading: 'Continue learning',
    allCourses: 'All courses',
    noCourses: 'No courses are published yet.',
    premiumBadge: 'Premium',
    loading: 'Loading…',
    loadFailed: 'This content could not be loaded. Check your connection and reload the page.',
    premiumRequired: 'This lesson is part of Premium. Upgrade your plan to read it.',
    unavailable: 'This lesson is not available yet.',
    notFound: 'This lesson could not be found. It may not be available in English.',
    courseNotFound: 'This course could not be found. It may not be available in English.',
    courseEmpty: 'This course has no lessons in English yet.',
    otherCourses: 'Choose another course',
    backToCourses: 'All courses',
    backToCourse: 'Back to the course',
    practise: 'Practise',
    chapters: 'Chapters',
    contents: 'In this lesson',
    askTutor: 'Ask the tutor about this lesson',
    readInBook: (language) => `Read about this in the book${language === undefined ? '' : ` (in ${language})`}`,
    earlier: 'Do you still remember?',
    earlierNote: 'Questions from the lessons before this one. They are only for you: nothing is saved or counted.',
    fromLesson: (title) => `From the lesson ${title}`,
    nextLesson: (title) => `Next: ${title}`,
    lessonCount: (total) => (total === 1 ? '1 lesson' : `${total} lessons`),
    lessonsDone: (done, total) => `${done} of ${total} ${total === 1 ? 'lesson' : 'lessons'} done`,
    done: 'Done',
    markDone: 'Mark as done',
    saving: 'Saving…',
    lessonDone: 'Lesson done',
    saved: (done, total) => `Saved. ${done} of ${total} ${total === 1 ? 'lesson' : 'lessons'} done.`,
    saveFailed: 'This could not be saved. Check your connection and try again.',
    saveLater: 'This could not be saved yet.',
    saveKept: 'It is kept on this device, and we try again when you next open a course or lesson.',
    saveMaintenance: 'Progress cannot be saved during maintenance. Try again shortly.',
    saveSignedOut: 'You are signed out. Sign in again to save your progress.',
  },
  sv: {
    coursesHeading: 'Kurser',
    continueHeading: 'Fortsätt lära dig',
    allCourses: 'Alla kurser',
    noCourses: 'Inga kurser är publicerade än.',
    premiumBadge: 'Premium',
    loading: 'Laddar…',
    loadFailed: 'Innehållet kunde inte laddas. Kontrollera anslutningen och ladda om sidan.',
    premiumRequired: 'Den här lektionen ingår i Premium. Uppgradera din plan för att läsa den.',
    unavailable: 'Den här lektionen är inte tillgänglig än.',
    notFound: 'Lektionen kunde inte hittas. Den kanske inte finns på svenska.',
    courseNotFound: 'Kursen kunde inte hittas. Den kanske inte finns på svenska.',
    courseEmpty: 'Den här kursen har inga lektioner på svenska än.',
    otherCourses: 'Välj en annan kurs',
    backToCourses: 'Alla kurser',
    backToCourse: 'Tillbaka till kursen',
    practise: 'Öva',
    chapters: 'Kapitel',
    contents: 'I den här lektionen',
    askTutor: 'Fråga handledaren om den här lektionen',
    readInBook: (language) => `Läs om detta i boken${language === undefined ? '' : ` (på ${language})`}`,
    earlier: 'Kommer du fortfarande ihåg?',
    earlierNote: 'Frågor från lektionerna före den här. De är bara till för dig: inget sparas eller räknas.',
    fromLesson: (title) => `Från lektionen ${title}`,
    nextLesson: (title) => `Nästa: ${title}`,
    lessonCount: (total) => (total === 1 ? '1 lektion' : `${total} lektioner`),
    lessonsDone: (done, total) => `${done} av ${total} ${total === 1 ? 'lektion klar' : 'lektioner klara'}`,
    done: 'Klar',
    markDone: 'Markera som klar',
    saving: 'Sparar…',
    lessonDone: 'Lektionen är klar',
    saved: (done, total) => `Sparat. ${done} av ${total} ${total === 1 ? 'lektion klar' : 'lektioner klara'}.`,
    saveFailed: 'Det gick inte att spara. Kontrollera anslutningen och försök igen.',
    saveLater: 'Det gick inte att spara än.',
    saveKept: 'Det finns kvar på den här enheten, och vi försöker igen nästa gång du öppnar en kurs eller lektion.',
    saveMaintenance: 'Framsteg kan inte sparas under underhållet. Försök igen om en stund.',
    saveSignedOut: 'Du är utloggad. Logga in igen för att spara dina framsteg.',
  },
};

export function lessonMessages(locale: Locale): LessonMessages {
  return MESSAGES[locale];
}
