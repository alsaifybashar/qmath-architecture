import type { Locale } from '../../../i18n/config';

export interface ArchiveMessages {
  mapHeading: string;
  mapLoading: string;
  mapFailed: string;
  mapEmpty: string;
  toIsland: string;
  map: string;
  noMap: string;
  weeks: string;
  weeksHint: string;
  xp: (xp: number) => string;
  shortWeek: (n: number) => string;
  newer: string;
  older: string;
  showOlder: string;
  loadingOlder: string;
  olderFailed: string;

  reviewHeading: string;
  reviewLoading: string;
  reviewFailed: string;
  unknownWeek: string;
  toMap: string;
  steps: string;
  step: (n: number, name: string) => string;
  back: string;
  next: string;
  finishedStep: string;
  finished: string;
  scene: string;
  noScene: string;
  didStep: string;
  focus: string;
  minutes: (n: number) => string;
  /** By `source` of the ledger. A source without a text is left out. */
  did: Readonly<Record<string, (n: number) => string>>;
  topics: string;
  repeatStep: string;
  repeat: string;
  repeatLoading: string;
  repeatNone: string;
  /** There are weak topics, but nothing to link to in this language. */
  repeatUnlisted: string;
  repeatFailed: string;
  toCourses: string;

  waitingHeading: string;
  waiting: string;
  openReview: string;
}

const hoursAndMinutes = (n: number) => [n >= 60 ? `${Math.floor(n / 60)} h` : '', n % 60 > 0 ? `${n % 60} min` : ''].filter(Boolean).join(' ');

const MESSAGES: Record<Locale, ArchiveMessages> = {
  en: {
    mapHeading: 'Your islands',
    mapLoading: 'Loading your islands…',
    mapFailed: 'Your islands cannot be shown right now. They are safe, and the rest of the site works as usual.',
    mapEmpty: 'You have no finished islands yet. The island of a week comes here when the week is over.',
    toIsland: 'To the island of this week',
    map: 'Your finished islands in 3D, the newest on the right. The left and right arrow keys move the map. The list has the same islands with links.',
    noMap: 'The 3D map cannot be shown in this browser. The list has the same islands.',
    weeks: 'Finished weeks',
    weeksHint: 'Choose a week here or its island on the map to see what you did.',
    xp: (xp) => `${xp} XP`,
    shortWeek: (n) => `Week ${n}`,
    newer: 'Newer islands',
    older: 'Older islands',
    showOlder: 'Show older weeks',
    loadingOlder: 'Loading older weeks…',
    olderFailed: 'The older weeks cannot be loaded right now.',

    reviewHeading: 'Week in review',
    reviewLoading: 'Loading your week…',
    reviewFailed: 'Your week cannot be shown right now. Your island is safe, and the rest of the site works as usual.',
    unknownWeek: 'You have no finished island from this week.',
    toMap: 'To the map',
    steps: 'Steps of the review',
    step: (n, name) => `Step ${n} of 3: ${name}`,
    back: 'Back',
    next: 'Next',
    finishedStep: 'Your island is finished',
    finished: 'It now has its place on your map, and you can visit it whenever you like.',
    scene: 'Your finished island in 3D. Arrow keys turn it, plus and minus zoom. The next step lists your topics of the week.',
    noScene: 'The 3D island cannot be shown in this browser. The next step lists what you did.',
    didStep: 'What you did',
    focus: 'Focus time',
    minutes: hoursAndMinutes,
    did: {
      'lesson.completed': (n) => (n === 1 ? '1 lesson' : `${n} lessons`),
      'exercise.attempted': (n) => (n === 1 ? '1 solved exercise' : `${n} solved exercises`),
      'exam.graded': (n) => (n === 1 ? '1 exam' : `${n} exams`),
      'planner.item.completed': (n) => (n === 1 ? '1 finished planner item' : `${n} finished planner items`),
      'profile.mastery.updated': (n) => (n === 1 ? 'Strong in 1 new topic' : `Strong in ${n} new topics`),
      'achievement.unlocked': (n) => (n === 1 ? '1 achievement' : `${n} achievements`),
    },
    topics: 'Your topics',
    repeatStep: 'Worth repeating',
    repeat: 'A little practice on these topics gives you the most right now.',
    repeatLoading: 'Finding topics to repeat…',
    repeatNone: 'No topic needs extra practice right now. Go on with your courses when you like.',
    repeatUnlisted: 'Some of your topics could use more practice, but we have nothing to open for them here. You find all lessons in your courses.',
    repeatFailed: 'We cannot suggest topics right now. You find all practice in your courses.',
    toCourses: 'To the courses',

    waitingHeading: 'A finished island',
    waiting: 'See what you did last time and find the island on your map.',
    openReview: 'Open the week in review',
  },
  sv: {
    mapHeading: 'Dina öar',
    mapLoading: 'Laddar dina öar…',
    mapFailed: 'Dina öar kan inte visas just nu. De är sparade och resten av sidan fungerar som vanligt.',
    mapEmpty: 'Du har inga färdiga öar än. Veckans ö kommer hit när veckan är slut.',
    toIsland: 'Till veckans ö',
    map: 'Dina färdiga öar i 3D, den nyaste till höger. Vänster och höger piltangent flyttar kartan. Listan har samma öar med länkar.',
    noMap: '3D-kartan kan inte visas i den här webbläsaren. Listan har samma öar.',
    weeks: 'Färdiga veckor',
    weeksHint: 'Välj en vecka här eller dess ö på kartan för att se vad du gjorde.',
    xp: (xp) => `${xp} XP`,
    shortWeek: (n) => `Vecka ${n}`,
    newer: 'Nyare öar',
    older: 'Äldre öar',
    showOlder: 'Visa äldre veckor',
    loadingOlder: 'Laddar äldre veckor…',
    olderFailed: 'De äldre veckorna kan inte laddas just nu.',

    reviewHeading: 'Din vecka i korthet',
    reviewLoading: 'Laddar din vecka…',
    reviewFailed: 'Din vecka kan inte visas just nu. Din ö är sparad och resten av sidan fungerar som vanligt.',
    unknownWeek: 'Du har ingen färdig ö från den här veckan.',
    toMap: 'Till kartan',
    steps: 'Genomgångens steg',
    step: (n, name) => `Steg ${n} av 3: ${name}`,
    back: 'Tillbaka',
    next: 'Nästa',
    finishedStep: 'Din ö är färdig',
    finished: 'Nu har den sin plats på din karta och du kan besöka den när du vill.',
    scene: 'Din färdiga ö i 3D. Piltangenterna vrider den, plus och minus zoomar. Nästa steg listar veckans ämnen.',
    noScene: '3D-ön kan inte visas i den här webbläsaren. Nästa steg listar vad du gjorde.',
    didStep: 'Det här gjorde du',
    focus: 'Fokustid',
    minutes: hoursAndMinutes,
    did: {
      'lesson.completed': (n) => (n === 1 ? '1 lektion' : `${n} lektioner`),
      'exercise.attempted': (n) => (n === 1 ? '1 löst övning' : `${n} lösta övningar`),
      'exam.graded': (n) => (n === 1 ? '1 prov' : `${n} prov`),
      'planner.item.completed': (n) => (n === 1 ? '1 avklarad punkt i planeringen' : `${n} avklarade punkter i planeringen`),
      'profile.mastery.updated': (n) => (n === 1 ? 'Stark i 1 nytt ämne' : `Stark i ${n} nya ämnen`),
      'achievement.unlocked': (n) => (n === 1 ? '1 utmärkelse' : `${n} utmärkelser`),
    },
    topics: 'Dina ämnen',
    repeatStep: 'Värt att repetera',
    repeat: 'Lite övning på de här ämnena ger dig mest just nu.',
    repeatLoading: 'Letar efter ämnen att repetera…',
    repeatNone: 'Inget ämne behöver extra övning just nu. Fortsätt med dina kurser när du vill.',
    repeatUnlisted: 'Några av dina ämnen behöver mer övning, men vi har inget att öppna för dem här. Alla lektioner finns i dina kurser.',
    repeatFailed: 'Vi kan inte föreslå ämnen just nu. All övning finns i dina kurser.',
    toCourses: 'Till kurserna',

    waitingHeading: 'En färdig ö',
    waiting: 'Se vad du gjorde senast och hitta ön på din karta.',
    openReview: 'Öppna veckan i korthet',
  },
};

export const archiveMessages = (locale: Locale): ArchiveMessages => MESSAGES[locale];
