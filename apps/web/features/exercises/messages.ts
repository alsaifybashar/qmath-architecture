import type { Locale } from '../../i18n/config';
import type { Problem } from '../exams/api';
import type { ExamMessages } from '../exams/messages';
import type { Shown } from './api';

export interface ExerciseMessages {
  heading: string;
  exercise: (n: number) => string;
  loading: string;
  loadFailed: string;
  check: string;
  checking: string;
  checkFailed: string;
  rejected: string;
  unreadable: string;
  unclearComma: string;
  /** A formula of the visual editor with an empty place. */
  emptyPlace: string;
  /** A matrix with an empty box, by its name. */
  emptyBox: (box: string) => string;
  correct: string;
  incorrect: string;
  grading: string;
  /** Below a wrong result while the solution is closed. */
  lookFirst: string;
  /** The same below an answer that could not be read. */
  writeAnew: string;
  /** The same while the answer is being graded: it can be right. */
  whileGrading: string;
  solution: string;
  hint: (n: number) => string;
  showHint: (n: number, of: number) => string;
  /** While the numbers of an exercise with random numbers are on their way. */
  loadingOne: string;
  loadOneFailed: string;
  /** The question with other random numbers. */
  newNumbers: string;
  newNumbersFailed: string;
  /** The author changed the question after the page showed it. */
  changed: string;
  signedOut: string;
  premiumRequired: string;
  /** premiumRequired while billing is off: nothing to upgrade to yet. */
  unavailable: string;
  maintenance: string;
  tooMany: string;
}

const MESSAGES: Record<Locale, ExerciseMessages> = {
  en: {
    heading: 'Exercises',
    exercise: (n) => `Exercise ${n}`,
    loading: 'Loading exercises…',
    loadFailed: 'The exercises could not be loaded. The lesson is still here; reload the page to try again.',
    check: 'Check answer',
    checking: 'Checking…',
    checkFailed: 'Your answer could not be checked. Check your connection and try again.',
    rejected: 'This answer could not be checked: it is too long or not in a form this exercise accepts.',
    unreadable: 'Write a number such as 0.25, not a fraction or text.',
    unclearComma: 'The comma is unclear. Write 2.5 with a point for a decimal, and log(8, 2) with a space for a logarithm with base 2.',
    emptyPlace: 'Fill in the empty place in the formula.',
    emptyBox: (box) => `Fill in every box. ${box} is empty.`,
    correct: 'Correct',
    incorrect: 'Not correct',
    grading: 'Your answer is being graded. The result appears here when it is ready.',
    lookFirst: 'Look for the mistake and try again, or open the solution.',
    writeAnew: 'Write it in another way and try again, or open the solution.',
    whileGrading: 'You can open the solution while you wait.',
    solution: 'Solution',
    hint: (n) => `Hint ${n}`,
    showHint: (n, of) => `Show hint ${n} of ${of}`,
    loadingOne: 'Loading the exercise…',
    loadOneFailed: 'This exercise could not be loaded. The rest of the page works.',
    newNumbers: 'New numbers',
    newNumbersFailed: 'New numbers could not be loaded. Try again in a moment.',
    changed: 'The question has changed, so your answer was not checked. It is still in the field: read the new question before you send it.',
    signedOut: 'Sign in to check your answers.',
    premiumRequired: 'These exercises are part of Premium.',
    unavailable: 'These exercises are not available yet.',
    maintenance: 'Exercises are under maintenance. Try again shortly.',
    tooMany: 'Too many answers right now. Wait a moment and try again.',
  },
  sv: {
    heading: 'Övningar',
    exercise: (n) => `Övning ${n}`,
    loading: 'Laddar övningar…',
    loadFailed: 'Övningarna kunde inte laddas. Lektionen finns kvar; ladda om sidan för att försöka igen.',
    check: 'Kontrollera svaret',
    checking: 'Kontrollerar…',
    checkFailed: 'Svaret kunde inte kontrolleras. Kontrollera anslutningen och försök igen.',
    rejected: 'Svaret kunde inte kontrolleras: det är för långt eller i en form som övningen inte tar emot.',
    unreadable: 'Skriv ett tal, till exempel 0,25, inte ett bråk eller text.',
    unclearComma: 'Kommat är otydligt. Skriv 2.5 med punkt för ett decimaltal och log(8, 2) med mellanslag för en logaritm med basen 2.',
    emptyPlace: 'Fyll i den tomma platsen i formeln.',
    emptyBox: (box) => `Fyll i alla rutor. ${box} är tom.`,
    correct: 'Rätt',
    incorrect: 'Inte rätt',
    grading: 'Ditt svar rättas. Resultatet visas här när det är klart.',
    lookFirst: 'Leta efter felet och försök igen, eller öppna lösningen.',
    writeAnew: 'Skriv svaret på ett annat sätt och försök igen, eller öppna lösningen.',
    whileGrading: 'Du kan öppna lösningen medan du väntar.',
    solution: 'Lösning',
    hint: (n) => `Ledtråd ${n}`,
    showHint: (n, of) => `Visa ledtråd ${n} av ${of}`,
    loadingOne: 'Laddar övningen…',
    loadOneFailed: 'Övningen kunde inte laddas. Resten av sidan fungerar.',
    newNumbers: 'Nya tal',
    newNumbersFailed: 'Nya tal kunde inte laddas. Försök igen om en stund.',
    changed: 'Frågan har ändrats, så ditt svar kontrollerades inte. Det finns kvar i fältet: läs den nya frågan innan du skickar det.',
    signedOut: 'Logga in för att kontrollera dina svar.',
    premiumRequired: 'Övningarna ingår i Premium.',
    unavailable: 'Övningarna är inte tillgängliga än.',
    maintenance: 'Övningarna har underhåll. Försök igen om en stund.',
    tooMany: 'För många svar just nu. Vänta en stund och försök igen.',
  },
};

export function exerciseMessages(locale: Locale): ExerciseMessages {
  return MESSAGES[locale];
}

/** The problem's own bilingual message when it has one, else ours; `fallback` for anything else. */
export function problemText(m: ExerciseMessages, locale: Locale, problem: Problem, fallback: string): string {
  if (problem.code === 'TIER_REQUIRED') return m.premiumRequired;
  if (problem.status === 401) return m.signedOut;
  if (problem.code === 'MAINTENANCE') return problem.message?.[locale] ?? m.maintenance;
  if (problem.status === 429) return m.tooMany;
  return fallback;
}

/** The one-line result of an attempt; `e` gives the exam wording shared with exam results (ADR-0047 `NOT_GRADED`). */
export function resultLine(m: ExerciseMessages, e: ExamMessages, shown: Shown): string {
  switch (shown.status) {
    case 'GRADED': {
      const verdict = shown.correct ? m.correct : m.incorrect;
      // No-break spaces: a narrow screen breaks the line before the points, not inside them.
      return shown.score !== undefined && shown.maxScore !== undefined ? `${verdict} · ${e.points(shown.score, shown.maxScore).replaceAll(' ', '\u00a0')}` : verdict;
    }
    case 'GRADING_AI':
    case 'GRADING_DEFERRED':
      return m.grading;
    case 'NOT_GRADED':
    case 'UNDETERMINED':
      return e.status[shown.status];
  }
}
