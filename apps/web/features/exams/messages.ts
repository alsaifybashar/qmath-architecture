import type { Locale } from '../../i18n/config';
import { EMPTY_PLACE, faultyBox, notSavedReason, type AnswerShape, type Draft } from './answers';
import type { ItemStatus } from './api';
import type { AnswerState, Question } from './attempt-session';
import { boxesOf, boxName } from './grid';

export interface ExamMessages {
  heading: string;
  noTemplates: string;
  minutes: (n: number) => string;
  questions: (n: number) => string;
  passMark: (percent: number) => string;
  premium: string;
  start: string;
  starting: string;
  confirmStart: (title: string, minutes: number) => string;
  /** The second start button: the same timed attempt, with the student's weak topics first. It is practice, not an exam result. */
  practice: string;
  confirmPractice: (title: string, minutes: number) => string;
  /** On the history row of a practice attempt. */
  practiceLabel: string;
  /** Shown on the attempt when the weak topics could not be read in time. */
  practiceNormalDraw: string;
  /** One line on the attempt and the result of a practice attempt. */
  practiceNote: string;
  practiceResultHeading: string;
  yourExams: string;
  /** Shown for an attempt whose exam is no longer listed. */
  unlistedExam: string;
  startedAt: (when: string) => string;
  /** On a running attempt, beside its title. */
  inProgress: string;
  continueExam: string;
  seeResult: string;
  more: string;
  moreShown: (n: number) => string;
  historyFailed: string;
  loading: string;
  loadFailed: string;
  premiumRequired: string;
  /** premiumRequired while billing is off: nothing to upgrade to yet. */
  unavailable: string;
  maintenance: string;
  retry: string;
  timeLeft: string;
  /** Instead of `timeLeft` once the exam has passed 5 minutes and 1 minute. */
  lessThan: (minutes: number) => string;
  /** Names the list of links to the questions. */
  questionList: string;
  answered: (n: number, total: number) => string;
  answerState: Record<AnswerState, string>;
  jumpTo: (n: number, state: string) => string;
  question: (n: number, total: number) => string;
  answerLabel: string;
  unitLabel: string;
  /** How to type an answer, by question type. */
  typing: Record<'numeric' | 'symbolic', string>;
  /** The same for each box of a matrix. */
  typingGrid: string;
  /** Names a box of a matrix. */
  box: (row: number, column: number) => string;
  /** An answer kept from before the question asked for a matrix of this size. */
  otherSize: (text: string) => string;
  readAs: (value: number | string) => string;
  /** Names the box with the formula, which takes the focus when it scrolls. Without `answerLabel` in it: that names the field. */
  readingLabel: string;
  /** A formula as Markdown. */
  formula: (latex: string) => string;
  /** How a typed formula is read, as Markdown. */
  readFormula: (latex: string) => string;
  /** The part of a typed formula that the grader cannot read, or what to write instead (`hintFor`). "$" stands for the whole formula: it comes from LaTeX that `toGraderText` keeps. */
  cannotRead: (part: string, hint?: 'twoWays' | 'sin' | 'cos' | 'tan') => string;
  trueLabel: string;
  falseLabel: string;
  noOptions: string;
  rejected: string;
  /** A numeric answer that is not a number. */
  unreadable: string;
  /** A symbolic answer with a comma that is no clear decimal comma. */
  unclearComma: string;
  /** A matrix with an empty box, by its name. */
  emptyBox: (box: string) => string;
  /** While a decimal comma waits for its digits, as in "2,". */
  halfTyped: string;
  /** While a formula of the visual editor has an empty place. */
  emptyPlace: string;
  /** The buttons that change between the two ways to write a formula. */
  openEditor: string;
  closeEditor: string;
  /** While the editor is open. */
  editorHint: string;
  editorLoading: string;
  editorFailed: string;
  /** The editor cannot show what is in the field. */
  editorRefused: string;
  /** Nor what was pasted into it. */
  editorPaste: string;
  empty: string;
  /** Follows rejected, unreadable or empty when the server holds an earlier answer. */
  earlierCounts: string;
  /** The draft gave way to a newer saved answer. */
  replaced: string;
  notAllSaved: string;
  /** Instead of `notAllSaved` when nothing is wrong: a matrix still has an empty box. */
  notYetSaved: string;
  signedOut: string;
  saved: string;
  saving: string;
  unsaved: string;
  submit: string;
  submitting: string;
  /** Comes before the submit questions. */
  unanswered: (n: number) => string;
  confirmSubmit: string;
  confirmNotSaved: string;
  /** Asked after confirmSubmit, when the save that a submit makes first did not work. */
  confirmSaveFailed: string;
  timeUp: string;
  /** Instead of `timeUp` when the server has not confirmed answers in time: one whose reply was lost may be saved. */
  timeUpUnconfirmed: (n: number) => string;
  resultHeading: string;
  total: (score: number, max: number) => string;
  passed: string;
  failed: string;
  stillGrading: string;
  gradingGaveUp: string;
  /** Beside `stillGrading` after a failed update, until the next one works. */
  updateFailed: string;
  refresh: string;
  notSubmitted: string;
  unsentLead: string;
  unsentAnswer: (n: number) => string;
  unsentEmpty: string;
  unsentClear: string;
  backToExam: string;
  backToExams: string;
  points: (score: number, max: number) => string;
  steps: string;
  showSolutions: string;
  hideSolutions: string;
  solutionsShown: string;
  solution: string;
  /** Opens the wrong answers one by one. */
  mistakes: (n: number) => string;
  mistake: (n: number, total: number) => string;
  tryAgain: string;
  /** Names the list of options of a multiple-choice question. */
  options: string;
  showSolution: string;
  previous: string;
  next: string;
  close: string;
  allRight: string;
  practise: string;
  noAnswer: string;
  solutionsPremium: string;
  /** solutionsPremium while billing is off. */
  solutionsUnavailable: string;
  status: Record<ItemStatus, string>;
}

const withComma = (n: number | string) => String(n).replace(/(\d)\.(?=\d)/g, '$1,');

const englishFormula = (latex: string) => `$\\displaystyle ${latex}$`;
const swedishFormula = (latex: string) => englishFormula(latex.replace(/(\d)\.(?=\d)/g, '$1{,}'));

const MESSAGES: Record<Locale, ExamMessages> = {
  en: {
    heading: 'Exams',
    noTemplates: 'No exams are available yet.',
    minutes: (n) => `${n} min`,
    questions: (n) => (n === 1 ? '1 question' : `${n} questions`),
    passMark: (p) => `Pass mark ${p} %`,
    premium: 'Premium',
    start: 'Start exam',
    starting: 'Starting…',
    confirmStart: (title, n) => `Start “${title}”? The clock starts at once and cannot be paused. You have ${n} min.`,
    practice: 'Practise my weak topics',
    confirmPractice: (title, n) => `Practise “${title}”? Questions on your weak topics come first, if you have any. The clock starts at once and cannot be paused. You have ${n} min. This is practice: it does not count in your exam result.`,
    practiceLabel: 'Practice',
    practiceNote: 'Practice: does not count in your exam result',
    practiceResultHeading: 'Practice result',
    practiceNormalDraw: 'We could not read your weak topics just now, so these questions are drawn as in the normal exam. This is still practice and does not count in your exam result.',
    yourExams: 'Your exams',
    unlistedExam: 'Exam',
    startedAt: (when) => `Started ${when}`,
    inProgress: 'In progress',
    continueExam: 'Continue',
    seeResult: 'See result',
    more: 'Show more',
    moreShown: (n) => (n === 1 ? '1 more exam shown.' : `${n} more exams shown.`),
    historyFailed: 'Your exams could not be loaded.',
    loading: 'Loading…',
    loadFailed: 'This could not be loaded. Check your connection and try again.',
    premiumRequired: 'This exam is part of Premium.',
    unavailable: 'This exam is not available yet.',
    maintenance: 'Exams are under maintenance. Your answers are kept; try again shortly.',
    retry: 'Try again',
    timeLeft: 'Time left',
    lessThan: (n) => (n === 1 ? 'Less than 1 minute left' : `Less than ${n} minutes left`),
    questionList: 'Questions',
    answered: (n, total) => `${n} of ${total} answered`,
    answerState: { answered: 'answered', unanswered: 'unanswered', notSaved: 'answer not saved' },
    jumpTo: (n, state) => `Question ${n}, ${state}`,
    question: (n, total) => `Question ${n} of ${total}`,
    answerLabel: 'Your answer',
    unitLabel: 'Unit (if any)',
    typing: { numeric: 'A decimal number, such as 2.5 or 2,5. No fractions.', symbolic: 'Type maths like this: x^2, sqrt(2), pi, 1/2, 2*x' },
    typingGrid: 'One number or expression in each box, such as 1/2, -3 or sqrt(2).',
    box: (row, column) => `Row ${row}, column ${column}`,
    otherSize: (text) => `Your earlier answer does not fit these boxes: ${text}`,
    readAs: (value) => `Read as ${value}`,
    readingLabel: 'How the formula is read',
    formula: englishFormula,
    readFormula: (latex) => `Read as ${englishFormula(latex)}`,
    cannotRead: (part, hint) =>
      hint === undefined
        ? part === '$'
          ? 'The formula cannot be read. Put a times sign between two factors, and brackets around what belongs together.'
          : `“${part}” cannot be read. Write an expression, such as x*y or sin(x)^2.`
        : hint === 'twoWays'
          ? 'Use brackets to show what belongs together, such as √(2x) or √(2)x.'
          : `Write arc${hint}(x) or 1/${hint}(x) instead of ${hint}^-1(x).`,
    trueLabel: 'True',
    falseLabel: 'False',
    noOptions: 'The options for this question could not be loaded.',
    notAllSaved: 'Some answers could not be saved',
    notYetSaved: 'Some answers are not saved yet',
    rejected: 'This answer could not be saved: it is too long or not in a form this question accepts.',
    unreadable: 'This answer is not saved: write a number such as 0.25, not a fraction or text.',
    unclearComma: 'This answer is not saved: the comma is unclear. Write 2.5 with a point for a decimal, and log(8, 2) with a space for a logarithm with base 2.',
    emptyBox: (box) => `Saved when every box is filled. ${box} is empty.`,
    halfTyped: 'Saved when the digits after the comma are there.',
    emptyPlace: 'Saved when the empty place in the formula is filled.',
    openEditor: 'Open the visual editor',
    closeEditor: 'Type as text',
    editorHint: 'The right arrow key leads out of a fraction, a root or a power.',
    editorLoading: 'The visual editor is loading. You can type here meanwhile.',
    editorFailed: 'The visual editor could not be loaded. Type your answer here instead.',
    editorRefused: 'The visual editor cannot show this text. Finish it here, or clear the field and open the editor again.',
    editorPaste: 'The pasted text could not be read as a formula.',
    empty: 'The empty field is not saved.',
    earlierCounts: 'Your earlier saved answer counts until a new one is saved.',
    replaced: 'A newer answer was saved in another tab or on another device, and it is now shown here. Change it if you want to answer something else.',
    signedOut: 'Your session has ended. Sign in again in another tab; your answers are kept on this device.',
    saved: 'All answers saved',
    saving: 'Saving…',
    unsaved: 'Saved on this device; will sync when the connection is back',
    submit: 'Submit exam',
    submitting: 'Submitting…',
    unanswered: (n) => (n === 1 ? '1 question is unanswered.' : `${n} questions are unanswered.`),
    confirmSubmit: 'Submit your answers? You cannot change them afterwards.',
    confirmNotSaved: 'Some answers are not saved and will not be graded as you see them. Submit anyway? You cannot change your answers afterwards.',
    confirmSaveFailed: 'Your last changes could not be saved, so they will not be graded. Cancel to stay in the exam and try again, or submit without them?',
    timeUp: 'Time is up. Your answers are being submitted.',
    timeUpUnconfirmed: (n) => `Time is up. We could not confirm that ${n === 1 ? '1 answer was' : `${n} answers were`} saved.`,
    resultHeading: 'Exam result',
    total: (s, m) => `Score: ${s} of ${m}`,
    passed: 'Passed',
    failed: 'Not passed',
    stillGrading: 'Some answers are still being graded. This page updates by itself.',
    gradingGaveUp: 'Grading is taking longer than usual. Check again later.',
    updateFailed: 'The last update failed. The page will try again.',
    refresh: 'Refresh',
    notSubmitted: 'This exam has not been submitted yet.',
    unsentLead: 'We could not confirm that these answers were saved before the exam closed, so they were probably not graded:',
    unsentAnswer: (n) => `Question ${n}`,
    unsentEmpty: 'emptied',
    unsentClear: 'I have read this',
    backToExam: 'Back to the exam',
    backToExams: 'All exams',
    points: (s, m) => `${s} / ${m} points`,
    steps: 'Steps',
    showSolutions: 'Show solutions',
    hideSolutions: 'Hide solutions',
    solutionsShown: 'Each question now shows your answer and the solution.',
    solution: 'Solution',
    mistakes: (n) => `Go through my mistakes (${n})`,
    mistake: (n, total) => `Mistake ${n} of ${total}`,
    options: 'Options',
    tryAgain: 'Try again on paper before you look at the solution.',
    showSolution: 'Show the solution',
    previous: 'Previous',
    next: 'Next',
    close: 'Close',
    allRight: 'All your answers were right.',
    practise: 'Practise the course',
    noAnswer: 'You did not answer this question.',
    solutionsPremium: 'The solutions to this exam are part of Premium.',
    solutionsUnavailable: 'The solutions to this exam are not available yet.',
    status: {
      GRADED: 'Graded',
      PENDING_SYMBOLIC: 'Being checked',
      GRADING_AI: 'Being graded',
      PENDING_AI: 'Waiting for grading',
      NOT_GRADED: 'Not graded, see the solution',
      UNDETERMINED: 'Answer could not be read',
    },
  },
  sv: {
    heading: 'Prov',
    noTemplates: 'Inga prov finns ännu.',
    minutes: (n) => `${n} min`,
    questions: (n) => (n === 1 ? '1 fråga' : `${n} frågor`),
    passMark: (p) => `Godkänt från ${p} %`,
    premium: 'Premium',
    start: 'Starta provet',
    starting: 'Startar…',
    confirmStart: (title, n) => `Starta ”${title}”? Tiden börjar genast och kan inte pausas. Du har ${n} min på dig.`,
    practice: 'Öva på mina svaga områden',
    confirmPractice: (title, n) => `Öva på ”${title}”? Frågor på dina svaga områden kommer först, om du har några. Tiden börjar genast och kan inte pausas. Du har ${n} min på dig. Det här är övning: det räknas inte i ditt provresultat.`,
    practiceLabel: 'Övning',
    practiceNote: 'Övning: räknas inte i ditt provresultat',
    practiceResultHeading: 'Övningsresultat',
    practiceNormalDraw: 'Vi kunde inte läsa dina svaga områden just nu, så frågorna är dragna som i det vanliga provet. Det är fortfarande övning och räknas inte i ditt provresultat.',
    yourExams: 'Dina prov',
    unlistedExam: 'Prov',
    startedAt: (when) => `Påbörjat ${when}`,
    inProgress: 'Pågår',
    continueExam: 'Fortsätt',
    seeResult: 'Se resultat',
    more: 'Visa fler',
    moreShown: (n) => (n === 1 ? '1 prov till visas.' : `${n} prov till visas.`),
    historyFailed: 'Dina prov kunde inte laddas.',
    loading: 'Laddar…',
    loadFailed: 'Det gick inte att ladda. Kontrollera anslutningen och försök igen.',
    premiumRequired: 'Det här provet ingår i Premium.',
    unavailable: 'Det här provet är inte tillgängligt än.',
    maintenance: 'Proven har underhåll. Dina svar sparas; försök igen om en stund.',
    retry: 'Försök igen',
    timeLeft: 'Tid kvar',
    lessThan: (n) => (n === 1 ? 'Mindre än 1 minut kvar' : `Mindre än ${n} minuter kvar`),
    questionList: 'Frågor',
    answered: (n, total) => `${n} av ${total} ${total === 1 ? 'besvarad' : 'besvarade'}`,
    answerState: { answered: 'besvarad', unanswered: 'obesvarad', notSaved: 'svaret är inte sparat' },
    jumpTo: (n, state) => `Fråga ${n}, ${state}`,
    question: (n, total) => `Fråga ${n} av ${total}`,
    answerLabel: 'Ditt svar',
    unitLabel: 'Enhet (om det finns)',
    typing: { numeric: 'Ett decimaltal, till exempel 2,5 eller 2.5. Inga bråk.', symbolic: 'Skriv matematik så här: x^2, sqrt(2), pi, 1/2, 2*x' },
    typingGrid: 'Ett tal eller uttryck i varje ruta, till exempel 1/2, -3 eller sqrt(2).',
    box: (row, column) => `Rad ${row}, kolumn ${column}`,
    otherSize: (text) => `Ditt tidigare svar passar inte i rutorna: ${text}`,
    readAs: (value) => `Läses som ${withComma(value)}`,
    readingLabel: 'Så läses formeln',
    formula: swedishFormula,
    readFormula: (latex) => `Läses som ${swedishFormula(latex)}`,
    cannotRead: (part, hint) =>
      hint === undefined
        ? part === '$'
          ? 'Formeln går inte att läsa. Sätt gångertecken mellan två faktorer och parenteser runt det som hör ihop.'
          : `”${part}” går inte att läsa. Skriv ett uttryck, till exempel x*y eller sin(x)^2.`
        : hint === 'twoWays'
          ? 'Sätt parenteser som visar vad som hör ihop, till exempel √(2x) eller √(2)x.'
          : `Skriv arc${hint}(x) eller 1/${hint}(x) i stället för ${hint}^-1(x).`,
    trueLabel: 'Sant',
    falseLabel: 'Falskt',
    noOptions: 'Svarsalternativen kunde inte laddas.',
    notAllSaved: 'Vissa svar kunde inte sparas',
    notYetSaved: 'Vissa svar är inte sparade än',
    rejected: 'Svaret kunde inte sparas: det är för långt eller i en form som frågan inte tar emot.',
    unreadable: 'Svaret är inte sparat: skriv ett tal, till exempel 0,25, inte ett bråk eller text.',
    unclearComma: 'Svaret är inte sparat: kommat är otydligt. Skriv 2.5 med punkt för ett decimaltal och log(8, 2) med mellanslag för en logaritm med basen 2.',
    emptyBox: (box) => `Sparas när alla rutor är ifyllda. ${box} är tom.`,
    halfTyped: 'Sparas när siffrorna efter kommat är på plats.',
    emptyPlace: 'Sparas när den tomma platsen i formeln är ifylld.',
    openEditor: 'Öppna den visuella redigeraren',
    closeEditor: 'Skriv som text',
    editorHint: 'Högerpilen leder ut ur ett bråk, en rot eller en potens.',
    editorLoading: 'Den visuella redigeraren laddas. Du kan skriva här under tiden.',
    editorFailed: 'Den visuella redigeraren kunde inte laddas. Skriv ditt svar här i stället.',
    editorRefused: 'Den visuella redigeraren kan inte visa den här texten. Skriv klart här, eller töm fältet och öppna redigeraren igen.',
    editorPaste: 'Den inklistrade texten gick inte att läsa som en formel.',
    empty: 'Det tomma fältet är inte sparat.',
    earlierCounts: 'Ditt tidigare sparade svar räknas tills ett nytt har sparats.',
    replaced: 'Ett nyare svar sparades i en annan flik eller på en annan enhet och visas nu här. Ändra det om du vill svara något annat.',
    signedOut: 'Din session har gått ut. Logga in igen i en annan flik; dina svar finns kvar på enheten.',
    saved: 'Alla svar sparade',
    saving: 'Sparar…',
    unsaved: 'Sparat på enheten; synkas när anslutningen är tillbaka',
    submit: 'Lämna in provet',
    submitting: 'Lämnar in…',
    unanswered: (n) => (n === 1 ? '1 fråga är obesvarad.' : `${n} frågor är obesvarade.`),
    confirmSubmit: 'Lämna in dina svar? Du kan inte ändra dem efteråt.',
    confirmNotSaved: 'Vissa svar är inte sparade och rättas inte så som du ser dem. Lämna in ändå? Du kan inte ändra dina svar efteråt.',
    confirmSaveFailed: 'Dina senaste ändringar kunde inte sparas och rättas därför inte. Avbryt för att stanna i provet och försöka igen, eller lämna in utan dem?',
    timeUp: 'Tiden är slut. Dina svar lämnas in.',
    timeUpUnconfirmed: (n) => `Tiden är slut. Vi kunde inte bekräfta att ${n} svar sparades.`,
    resultHeading: 'Provresultat',
    total: (s, m) => `Poäng: ${withComma(s)} av ${withComma(m)}`,
    passed: 'Godkänd',
    failed: 'Inte godkänd',
    stillGrading: 'Vissa svar rättas fortfarande. Sidan uppdateras av sig själv.',
    gradingGaveUp: 'Rättningen tar längre tid än vanligt. Titta igen senare.',
    updateFailed: 'Den senaste uppdateringen misslyckades. Sidan försöker igen.',
    refresh: 'Uppdatera',
    notSubmitted: 'Provet är inte inlämnat än.',
    unsentLead: 'Vi kunde inte bekräfta att de här svaren sparades innan provet stängdes, så de har troligen inte rättats:',
    unsentAnswer: (n) => `Fråga ${n}`,
    unsentEmpty: 'tömt',
    unsentClear: 'Jag har läst det här',
    backToExam: 'Tillbaka till provet',
    backToExams: 'Alla prov',
    points: (s, m) => `${withComma(s)} / ${withComma(m)} poäng`,
    steps: 'Steg',
    showSolutions: 'Visa lösningar',
    hideSolutions: 'Dölj lösningar',
    solutionsShown: 'Varje fråga visar nu ditt svar och lösningen.',
    solution: 'Lösning',
    mistakes: (n) => `Gå igenom mina fel (${n})`,
    mistake: (n, total) => `Fel ${n} av ${total}`,
    options: 'Svarsalternativ',
    tryAgain: 'Försök igen på papper innan du tittar på lösningen.',
    showSolution: 'Visa lösningen',
    previous: 'Föregående',
    next: 'Nästa',
    close: 'Stäng',
    allRight: 'Alla dina svar var rätt.',
    practise: 'Öva på kursen',
    noAnswer: 'Du svarade inte på frågan.',
    solutionsPremium: 'Lösningarna till provet ingår i Premium.',
    solutionsUnavailable: 'Lösningarna till provet är inte tillgängliga än.',
    status: {
      GRADED: 'Rättad',
      PENDING_SYMBOLIC: 'Kontrolleras',
      GRADING_AI: 'Rättas',
      PENDING_AI: 'Väntar på rättning',
      NOT_GRADED: 'Inte rättad, se lösningen',
      UNDETERMINED: 'Svaret kunde inte läsas',
    },
  },
};

export function examMessages(locale: Locale): ExamMessages {
  return MESSAGES[locale];
}

/** Why an answer cannot be sent as typed (`toAnswer`), in the words of an exam or an exercise. In a matrix it names the box. */
export function unreadableText(m: Pick<ExamMessages, 'unreadable' | 'unclearComma' | 'emptyPlace' | 'emptyBox' | 'box'> & { halfTyped?: string }, q: AnswerShape, draft: Draft | undefined): string {
  if (q.type !== 'symbolic') return m.unreadable;
  const text = draft?.text ?? '';
  const faulty = q.grid && faultyBox(text, q.grid);
  const at = q.grid && faulty ? (boxesOf(text, q.grid)?.[faulty.index] ?? '') : text;
  const why = at.includes(EMPTY_PLACE) ? m.emptyPlace : (notSavedReason(q, draft, false, false) === 'halfTyped' && m.halfTyped) || m.unclearComma;
  if (!q.grid || !faulty) return why;
  const name = boxName(m, faulty.index, q.grid);
  return faulty.reason === 'unfinished' ? m.emptyBox(name) : `${name}. ${why}`;
}

/** What the student confirms before the exam is submitted. */
export function confirmText(m: ExamMessages, question: Question, unanswered: number): string {
  const text = { submit: m.confirmSubmit, notSaved: m.confirmNotSaved, saveFailed: m.confirmSaveFailed }[question];
  return unanswered > 0 ? `${m.unanswered(unanswered)} ${text}` : text;
}

/** The problem's own bilingual message when it has one, else ours. */
export function problemText(m: ExamMessages, locale: Locale, problem: { status: number; code?: string; message?: Record<Locale, string> }): string {
  if (problem.code === 'TIER_REQUIRED') return m.premiumRequired;
  if (problem.status === 401) return m.signedOut;
  if (problem.code === 'MAINTENANCE') return problem.message?.[locale] ?? m.maintenance;
  return m.loadFailed;
}
