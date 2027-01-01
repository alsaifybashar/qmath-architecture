import type { Locale } from '../../../i18n/config';

type Count = (n: number) => string;
/** A finding in words. It says what goes together, never why (ADR-0063 point 4). Shares are whole percents. */
interface Claim {
  title: string;
  /** After the share in the situation of the claim. */
  versus: (other: number) => string;
  from: Count;
}

export interface InsightMessages {
  /** Over the finding, while there is none. */
  heading: string;
  loading: string;
  failed: string;
  unavailable: string;
  retry: string;
  goingWell: string;
  worthTrying: string;
  /** A due review or an open mistake: a count, not a pattern. */
  toDo: string;
  IMPROVING: Claim;
  FORGETTING: Claim;
  TOO_FAST: Claim;
  hintsTitle: string;
  /** After "26 of 50". */
  hintsVersus: (topic: string | undefined) => string;
  hintsFrom: Count;
  readLesson: (topic: string) => string;
  practise: (topic: string) => string;
  reviewTitle: (topic: string | undefined) => string;
  reviewsReady: Count;
  /** After a number that was not counted to the end. */
  orMore: string;
  startReview: string;
  mistakesTitle: string;
  mistakesLeft: Count;
  mistakesFrom: Count;
  toMistakes: string;
  clearTitle: string;
  clearFrom: string;
  reviewFrom: string;
  /** After the number of repaired mistakes. */
  nowRight: Count;
  /** Over plain numbers, good or not. */
  rightNow: string;
  of: Count;
  /** After a count. */
  rightFirst: string;
  rightFirstHeading: string;
  /** Fewer than 10 first tries. */
  soFar: string;
  unlockAfter: Count;
  /** Before the first answer. */
  unlockFirst: Count;
  answers: string;
  more: string;
  /** Until all key numbers are there. */
  numbersLoading: string;
  streakDone: string;
  /** Today is open and yesterday counts, so a day off would not end the streak. */
  streakOpen: string;
  /** Yesterday was missed: a second day would end it. Said without a hint at a loss. */
  streakMissed: string;
  streakStart: string;
  streakHow: string;
  /** After the number. */
  studyDays: Count;
  /** After the XP of today. */
  xpToday: Count;
  /** The same, once it is the goal or more. */
  xpReached: string;
  goalToday: string;
  goalReached: string;
  change: string;
  /** The name of the link `change`, which starts with the words that are seen. */
  changeGoal: string;
  /** The goal was changed during the week. */
  nextGoal: Count;
  /** On a part that does not follow one course. */
  allCourses: string;
  patterns: string;
  patternsHint: string;
  numbers: string;
  numbersHint: string;
  reviews: string;
  mistakes: string;
  noMistakes: string;
  mistakesNow: Count;
  easy: string;
  medium: string;
  hard: string;
  unlock: string;
  unlockNumbersAt: string;
  unlockNumbers: string;
  unlockNumbersHint: string;
  unlockPatternsAt: string;
  unlockPatternsHint: string;
  history: string;
  asTable: string;
  details: string;
  date: string;
  result: string;
  /** Above the parts that are read when the student opens them. */
  restLoading: string;
  restFailed: string;
  firstTries: string;
  firstTriesHint: string;
  firstTriesLabel: (level: string, shares: string) => string;
  laterHarder: string;
  level: string;
  answersUntil: string;
  right: string;
  lineNeeds: (n: number, needed: number) => string;
  weeksHeading: string;
  week: Count;
  weekHead: string;
  weekOpen: string;
  focusTotal: (time: string, weeks: number) => string;
  masteryNow: Count;
  focusTime: string;
  focusWeekly: string;
  mastery: string;
  masteryWeekly: string;
  masteryLabel: (from: number, to: number) => string;
  masteryHint: string;
  lastSevenDays: string;
  topics: string;
  topicsHint: string;
  marksHint: string;
  onTheWay: string;
  lastAnswers: string;
  markRight: string;
  markWrong: string;
  answersCount: Count;
  reviewNow: string;
  reviewOn: (date: string) => string;
  allTopics: Count;
  fewerTopics: Count;
  notPractised: Count;
  rightWithHint: string;
  repaired: string;
  lastPractised: (date: string) => string;
  readyNow: string;
  nextReview: (date: string) => string;
}

const MESSAGES: Record<Locale, InsightMessages> = {
  en: {
    heading: 'What your answers show',
    loading: 'Looking at your answers…',
    failed: 'This cannot be loaded right now. Nothing is lost.',
    unavailable: 'Your answers cannot be read right now, so there are no numbers from them. Nothing is lost.',
    retry: 'Try again',
    goingWell: 'Going well',
    worthTrying: 'Worth trying',
    toDo: 'To work on',
    IMPROVING: {
      title: 'You are right on the first try more often than before, in the same topics',
      versus: (other) => `right in your later answers, ${other} % in the earlier ones`,
      from: (n) => `From ${n} answers, compared in the same topic and level`,
    },
    FORGETTING: {
      title: 'A break of two weeks or more goes together with fewer right answers',
      versus: (other) => `right after a break, ${other} % when you had practised within a week`,
      from: (n) => `From ${n} answers, compared in the same topic and level`,
    },
    TOO_FAST: {
      title: 'Quick answers go together with fewer right answers',
      versus: (other) => `right when you took less than half your usual time, ${other} % otherwise`,
      from: (n) => `From ${n} answers, compared in the same level`,
    },
    hintsTitle: 'Many of your right answers used a hint',
    hintsVersus: (topic) => `right answers with a hint${topic ? `, most often in ${topic}` : ''}`,
    hintsFrom: (n) => `From your ${n} latest right answers on the first try`,
    readLesson: (topic) => `Read the lesson: ${topic}`,
    practise: (topic) => `Practise: ${topic}`,
    reviewTitle: (topic) => (topic ? `A good time to review: ${topic}` : 'A good time for a review'),
    reviewsReady: (n) => (n === 1 ? 'topic is ready for review' : 'topics are ready for review'),
    orMore: 'or more',
    startReview: 'Start the review',
    mistakesTitle: 'Your mistakes are good practice',
    mistakesLeft: (n) => (n === 1 ? 'mistake left to go through' : 'mistakes left to go through'),
    mistakesFrom: (n) => (n === 1 ? 'From 1 exercise that went wrong' : `From ${n} exercises that went wrong`),
    toMistakes: 'Go through my mistakes',
    clearTitle: 'No topic to review and no mistakes left',
    clearFrom: 'When there is something to work on, it stands here.',
    reviewFrom: 'From when you last practised, and how it went',
    nowRight: (n) => (n === 1 ? 'mistake is now right' : 'mistakes are now right'),
    rightNow: 'Right now',
    of: (n) => `of ${n}`,
    rightFirst: 'right on the first try',
    rightFirstHeading: 'Right on the first try',
    soFar: 'So far',
    unlockAfter: (n) => (n === 1 ? 'exercises answered. 1 more, and you see your first numbers.' : `exercises answered. ${n} more, and you see your first numbers.`),
    unlockFirst: (n) => `Answer ${n} exercises, and you see your first numbers.`,
    answers: 'Exercises answered',
    more: 'Statistics, topics and habits',
    numbersLoading: 'Getting your numbers…',
    streakDone: 'Done today',
    streakOpen: 'Study today and your streak grows. Missing one day is fine.',
    streakMissed: 'Your streak is alive. One exercise today is enough.',
    streakStart: 'Start a streak today',
    streakHow: 'One lesson or one exercise is enough.',
    studyDays: (n) => `study ${n === 1 ? 'day' : 'days'} in the last 30 days`,
    xpToday: (goal) => `of ${goal} XP today`,
    xpReached: 'XP today',
    goalToday: 'Today’s goal',
    goalReached: 'Goal reached',
    change: 'Change on the island',
    changeGoal: 'Change on the island: daily goal',
    nextGoal: (goal) => `Next island: ${goal} XP`,
    allCourses: 'All courses together',
    patterns: 'Patterns in your answers',
    patternsHint: 'Only your own answers. Things that go together, not the reason why.',
    numbers: 'Your numbers right now',
    numbersHint: 'Plain counts from your answers.',
    reviews: 'Reviews',
    mistakes: 'Mistakes',
    noMistakes: 'No mistakes to go through.',
    mistakesNow: (left) => `are now right, ${left} ${left === 1 ? 'is' : 'are'} left`,
    easy: 'Easy',
    medium: 'Medium',
    hard: 'Hard',
    unlock: 'What you unlock',
    unlockNumbersAt: 'After 10 exercises',
    unlockNumbers: 'Your numbers',
    unlockNumbersHint: 'Topics to review, mistakes that are now right, and right on the first try at each level.',
    unlockPatternsAt: 'Later',
    unlockPatternsHint: 'What goes together with right answers for you. A pattern appears when there is enough to go on, and that takes time.',
    history: 'Detailed history',
    asTable: 'Show as a table',
    details: 'Show details',
    date: 'Date',
    result: 'Result',
    restLoading: 'Loading the rest of your numbers…',
    restFailed: 'Some of your numbers cannot be shown right now. Nothing is lost.',
    firstTries: 'Right on the first try over time',
    firstTriesHint: 'Each dot shows how many of 20 answers were right on the first try.',
    firstTriesLabel: (level, shares) => `Right on the first try, ${level.toLowerCase()} exercises: ${shares}`,
    laterHarder: 'Later topics are often harder, so a line can go down while you are learning.',
    level: 'Level',
    answersUntil: '20 answers up to',
    right: 'Right',
    lineNeeds: (n, needed) => `A line needs ${needed} answers at this level. You have ${n}.`,
    weeksHeading: 'Focus time and mastery',
    week: (n) => `Week ${n}`,
    weekHead: 'Week',
    weekOpen: '(so far)',
    focusTotal: (time, weeks) => `${time} of focus in the last ${weeks} weeks.`,
    masteryNow: (n) => `On average you master ${n} % of each topic you have met.`,
    focusTime: 'Focus time',
    focusWeekly: 'Focus time each week',
    mastery: 'Mastery',
    masteryWeekly: 'Mastery of the topics you have met',
    masteryLabel: (from, to) => `Mastery of the topics you have met: from ${from} % to ${to} %`,
    masteryHint: 'A new topic starts low, so the line can go down when you begin one.',
    lastSevenDays: 'Focus minutes, last seven days',
    topics: 'Your topics',
    marksHint: 'The marks are your latest answers, newest on the right.',
    topicsHint: 'Weakest first, with how much of the topic you master. Choose one to see your numbers and what to do next.',
    onTheWay: 'On the way',
    lastAnswers: 'Last answers, oldest first',
    markRight: 'right',
    markWrong: 'wrong',
    answersCount: (n) => (n === 1 ? '1 answer' : `${n} answers`),
    reviewNow: 'Review: now',
    reviewOn: (date) => `Review: ${date}`,
    allTopics: (n) => `Show all ${n} topics`,
    fewerTopics: (n) => `Show the ${n} weakest`,
    notPractised: (n) => `Not practised yet (${n})`,
    rightWithHint: 'Of these, right with a hint',
    repaired: 'Mistakes that are now right',
    lastPractised: (date) => `Last practised ${date}`,
    readyNow: 'It is ready for a review now',
    nextReview: (date) => `Next review ${date}`,
  },
  sv: {
    heading: 'Vad dina svar visar',
    loading: 'Tittar på dina svar…',
    failed: 'Det här kan inte hämtas just nu. Inget har gått förlorat.',
    unavailable: 'Dina svar kan inte läsas just nu, så det finns inga siffror från dem. Inget har gått förlorat.',
    retry: 'Försök igen',
    goingWell: 'Går bra',
    worthTrying: 'Värt att pröva',
    toDo: 'Att öva på',
    IMPROVING: {
      title: 'Du har rätt på första försöket oftare än förut, i samma ämnen',
      versus: (other) => `rätt i dina senare svar, ${other} % i de tidigare`,
      from: (n) => `Bygger på ${n} svar, jämförda inom samma ämne och nivå`,
    },
    FORGETTING: {
      title: 'Ett uppehåll på två veckor eller mer hänger ihop med färre rätta svar',
      versus: (other) => `rätt efter ett uppehåll, ${other} % när du hade övat inom en vecka`,
      from: (n) => `Bygger på ${n} svar, jämförda inom samma ämne och nivå`,
    },
    TOO_FAST: {
      title: 'Snabba svar hänger ihop med färre rätta svar',
      versus: (other) => `rätt när du tog mindre än halva din vanliga tid, ${other} % annars`,
      from: (n) => `Bygger på ${n} svar, jämförda inom samma nivå`,
    },
    hintsTitle: 'I många av dina rätta svar använde du en ledtråd',
    hintsVersus: (topic) => `rätta svar med ledtråd${topic ? `, oftast i ${topic}` : ''}`,
    hintsFrom: (n) => `Från dina ${n} senaste rätta svar på första försöket`,
    readLesson: (topic) => `Läs lektionen: ${topic}`,
    practise: (topic) => `Öva: ${topic}`,
    reviewTitle: (topic) => (topic ? `Dags att repetera: ${topic}` : 'Dags att repetera'),
    reviewsReady: (n) => (n === 1 ? 'ämne att repetera' : 'ämnen att repetera'),
    orMore: 'eller fler',
    startReview: 'Starta repetitionen',
    mistakesTitle: 'Dina misstag är bra övning',
    mistakesLeft: () => 'misstag kvar att gå igenom',
    mistakesFrom: (n) => (n === 1 ? 'Från 1 övning som blev fel' : `Från ${n} övningar som blev fel`),
    toMistakes: 'Gå igenom mina misstag',
    clearTitle: 'Inget ämne att repetera och inga misstag kvar',
    clearFrom: 'När det finns något att öva på står det här.',
    reviewFrom: 'Bygger på när du senast övade och hur det gick',
    nowRight: () => 'misstag är nu rätt',
    rightNow: 'Just nu',
    of: (n) => `av ${n}`,
    rightFirst: 'rätt på första försöket',
    rightFirstHeading: 'Rätt på första försöket',
    soFar: 'Hittills',
    unlockAfter: (n) => `övningar besvarade. ${n} till, så ser du dina första siffror.`,
    unlockFirst: (n) => `Svara på ${n} övningar, så ser du dina första siffror.`,
    answers: 'Besvarade övningar',
    more: 'Statistik, ämnen och vanor',
    numbersLoading: 'Hämtar dina siffror…',
    streakDone: 'Klart för i dag',
    streakOpen: 'Plugga i dag så växer sviten. Det gör inget om du missar en dag.',
    streakMissed: 'Sviten lever. En övning i dag räcker.',
    streakStart: 'Börja en svit i dag',
    streakHow: 'Det räcker med en lektion eller en övning.',
    studyDays: (n) => `${n === 1 ? 'pluggdag' : 'pluggdagar'} de senaste 30 dagarna`,
    xpToday: (goal) => `av ${goal} XP i dag`,
    xpReached: 'XP i dag',
    goalToday: 'Dagens mål',
    goalReached: 'Målet nått',
    change: 'Ändra på ön',
    changeGoal: 'Ändra på ön: dagligt mål',
    nextGoal: (goal) => `${goal} XP från nästa ö`,
    allCourses: 'Alla kurser tillsammans',
    patterns: 'Mönster i dina svar',
    patternsHint: 'Bara dina egna svar. Sådant som hänger ihop, inte varför.',
    numbers: 'Dina siffror just nu',
    numbersHint: 'Räknat direkt från dina svar.',
    reviews: 'Repetition',
    mistakes: 'Misstag',
    noMistakes: 'Inga misstag att gå igenom.',
    mistakesNow: (left) => `är nu rätt, ${left} är kvar`,
    easy: 'Lätta',
    medium: 'Medelsvåra',
    hard: 'Svåra',
    unlock: 'Det här låser du upp',
    unlockNumbersAt: 'Efter 10 övningar',
    unlockNumbers: 'Dina siffror',
    unlockNumbersHint: 'Ämnen att repetera, misstag som nu är rätt och rätt på första försöket på varje nivå.',
    unlockPatternsAt: 'Senare',
    unlockPatternsHint: 'Vad som hänger ihop med rätta svar för dig. Ett mönster visas när det finns tillräckligt att gå på, och det tar tid.',
    history: 'Detaljerad historik',
    asTable: 'Visa som tabell',
    details: 'Visa detaljer',
    date: 'Datum',
    result: 'Resultat',
    restLoading: 'Laddar resten av dina siffror…',
    restFailed: 'Några av dina siffror kan inte visas just nu. Inget har gått förlorat.',
    firstTries: 'Rätt på första försöket över tid',
    firstTriesHint: 'Varje punkt visar hur många av 20 svar som blev rätt på första försöket.',
    firstTriesLabel: (level, shares) => `Rätt på första försöket, ${level.toLowerCase()} övningar: ${shares}`,
    laterHarder: 'Senare ämnen är ofta svårare, så en linje kan gå ner medan du lär dig.',
    level: 'Nivå',
    answersUntil: '20 svar till och med',
    right: 'Rätt',
    lineNeeds: (n, needed) => `En linje behöver ${needed} svar på den här nivån. Du har ${n}.`,
    weeksHeading: 'Fokustid och behärskning',
    week: (n) => `Vecka ${n}`,
    weekHead: 'Vecka',
    weekOpen: '(hittills)',
    focusTotal: (time, weeks) => `${time} fokus de senaste ${weeks} veckorna.`,
    masteryNow: (n) => `I snitt behärskar du ${n} % av ämnena du har börjat med.`,
    focusTime: 'Fokustid',
    focusWeekly: 'Fokustid varje vecka',
    mastery: 'Behärskat',
    masteryWeekly: 'Så mycket behärskar du av ämnena du har börjat med',
    masteryLabel: (from, to) => `Hur väl du behärskar ämnena du har börjat med: från ${from} % till ${to} %`,
    masteryHint: 'Ett nytt ämne börjar lågt, så linjen kan gå ner när du börjar på ett.',
    lastSevenDays: 'Fokusminuter, senaste sju dagarna',
    topics: 'Dina ämnen',
    marksHint: 'Markeringarna är dina senaste svar, det nyaste till höger.',
    topicsHint: 'Svagast först, med hur mycket av ämnet du behärskar. Välj ett för att se dina siffror och vad du kan göra nu.',
    onTheWay: 'På väg',
    lastAnswers: 'Senaste svaren, äldst först',
    markRight: 'rätt',
    markWrong: 'fel',
    answersCount: (n) => `${n} svar`,
    reviewNow: 'Repetition: nu',
    reviewOn: (date) => `Repetition: ${date}`,
    allTopics: (n) => `Visa alla ${n} ämnen`,
    fewerTopics: (n) => `Visa de ${n} svagaste`,
    notPractised: (n) => `Inte övade än (${n})`,
    rightWithHint: 'Varav med ledtråd',
    repaired: 'Misstag som nu är rätt',
    lastPractised: (date) => `Övades senast ${date}`,
    readyNow: 'Det är dags att repetera nu',
    nextReview: (date) => `Repetera nästa gång ${date}`,
  },
};

export const insightMessages = (locale: Locale): InsightMessages => MESSAGES[locale];
