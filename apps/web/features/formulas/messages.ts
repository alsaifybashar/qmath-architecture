import type { Locale } from '../../i18n/config';

export interface FormulaMessages {
  /** The link on the course page, and the page's title until the course's name has loaded. */
  heading: string;
  courseHeading: (course: string) => string;
  print: string;
  empty: string;
  premiumRequired: string;
  /** premiumRequired while billing is off: nothing to upgrade to yet. */
  unavailable: string;
  test: string;
  backToSheet: string;
  left: (n: number) => string;
  fromLesson: (lesson: string) => string;
  task: string;
  show: string;
  formula: string;
  knew: string;
  notYet: string;
  selfJudged: string;
  /** Printed in place of a card. */
  printFromSheet: string;
  doneHeading: string;
  knewFirst: (knew: number, all: number) => string;
  encouragement: string;
  readAgain: string;
  testMissed: string;
  testAll: string;
}

const MESSAGES: Record<Locale, FormulaMessages> = {
  en: {
    heading: 'Formula sheet',
    courseHeading: (course) => `Formula sheet: ${course}`,
    print: 'Print',
    empty: 'This course has no formula sheet yet.',
    premiumRequired: 'There are more formulas in the Premium lessons of this course.',
    unavailable: 'This course has more formulas, in lessons that are not available yet.',
    test: 'Test yourself',
    backToSheet: 'Back to the sheet',
    left: (n) => (n === 1 ? '1 formula left' : `${n} formulas left`),
    fromLesson: (lesson) => `From the lesson ${lesson}`,
    task: 'Write the formula down from memory. Then show it and compare.',
    show: 'Show the formula',
    formula: 'The formula',
    knew: 'I knew it',
    notYet: 'Not yet',
    selfJudged: 'You judge your answer yourself. The test gives no points and does not change your mastery or your streak. Nothing is saved.',
    printFromSheet: 'Go back to the sheet to print the formulas.',
    doneHeading: 'That was the last formula',
    knewFirst: (knew, all) =>
      all === 1
        ? knew === 1
          ? 'You knew the formula the first time.'
          : 'You did not know the formula the first time, but you did in the end.'
        : knew === 0
          ? `You did not know any of the ${all} formulas the first time, but you did in the end.`
          : `You knew ${knew} of ${all} formulas the first time${knew === all ? '' : ', and the rest in the end'}.`,
    encouragement: 'Trying to remember a formula helps you learn it, even when you do not get it right.',
    readAgain: 'Read these again',
    testMissed: 'Test only these again',
    testAll: 'Test all again',
  },
  sv: {
    heading: 'Formelblad',
    courseHeading: (course) => `Formelblad: ${course}`,
    print: 'Skriv ut',
    empty: 'Den här kursen har inget formelblad än.',
    premiumRequired: 'Det finns fler formler i kursens Premium-lektioner.',
    unavailable: 'Kursen har fler formler, i lektioner som inte är tillgängliga än.',
    test: 'Testa dig själv',
    backToSheet: 'Tillbaka till formelbladet',
    left: (n) => (n === 1 ? '1 formel kvar' : `${n} formler kvar`),
    fromLesson: (lesson) => `Från lektionen ${lesson}`,
    task: 'Skriv ner formeln ur minnet. Visa den sedan och jämför.',
    show: 'Visa formeln',
    formula: 'Formeln',
    knew: 'Jag kunde den',
    notYet: 'Inte än',
    selfJudged: 'Du bedömer ditt svar själv. Testet ger inga poäng och ändrar varken hur mycket du behärskar eller din svit. Inget sparas.',
    printFromSheet: 'Gå tillbaka till formelbladet för att skriva ut formlerna.',
    doneHeading: 'Det var den sista formeln',
    knewFirst: (knew, all) =>
      all === 1
        ? knew === 1
          ? 'Du kunde formeln första gången.'
          : 'Du kunde inte formeln första gången, men du kunde den till slut.'
        : knew === 0
          ? `Du kunde ingen av de ${all} formlerna första gången, men du kunde dem till slut.`
          : `Du kunde ${knew} av ${all} formler första gången${knew === all ? '' : ' och resten till slut'}.`,
    encouragement: 'Att försöka minnas en formel hjälper dig att lära dig den, även när det inte blir rätt.',
    readAgain: 'Läs de här igen',
    testMissed: 'Testa bara de här igen',
    testAll: 'Testa alla igen',
  },
};

export function formulaMessages(locale: Locale): FormulaMessages {
  return MESSAGES[locale];
}
