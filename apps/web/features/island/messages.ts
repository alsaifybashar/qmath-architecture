import type { Locale } from '../../i18n/config';

export interface IslandMessages {
  heading: string;
  loading: string;
  failed: string;
  retry: string;
  week: (number: number, dates: string) => string;
  level: (n: number) => string;
  /** XP since this level began, of what the level takes. */
  toNextLevel: (xp: number, needed: number, level: number) => string;
  highestLevel: (xp: number) => string;
  daysLeft: (n: number) => string;
  levelProgress: string;
  today: string;
  /** After the XP of today. */
  ofGoal: (goal: number) => string;
  howHeading: string;
  /** `selfReportedMax` is the most XP a day for what students report themselves. Without it the limit has no number. */
  how: (selfReportedMax?: number) => string[];
  weekIsland: string;
  sceneLoading: string;
  noScene: string;
  scene: string;
  turnLeft: string;
  turnRight: string;
  zoomIn: string;
  zoomOut: string;
  earlierLevel: string;
  laterLevel: string;
  levelNow: (n: number) => string;
  now: string;
  levelEarlier: (n: number) => string;
  landmarks: (n: number) => string;
  landmarksHint: string;
  xpThisWeek: (xp: number) => string;
  strong: string;
  strongMeans: string;
  practise: string;
  readLesson: string;
  emptyHeading: string;
  empty: string;
  focusHeading: string;
  focusClock: string;
  focusMinutes: string;
  focusTopic: string;
  noTopic: string;
  focusStart: string;
  focusEnd: string;
  endsAt: (time: string) => string;
  timeUp: string;
  /** `minutes` and `xp` as the server settled them. */
  focusResult: (minutes: number, xp: number) => string;
  focusLimit: string;
  focusToday: (minutes: number, xp: number, max: number) => string;
  running: string;
  startFailed: string;
  close: string;
  endFailed: string;
  /** The time is up, and the server did not answer. */
  stuck: string;
  goalHeading: string;
  goalNote: string;
  /** Before the first XP of the week, when this island does not have its goal yet. */
  goalNoteNow: string;
  goalSaved: string;
  goalFailed: string;
  picture: (level: number) => string;
  xpComing: string;
  xpGained: (xp: number) => string;
  xpNone: string;
  nextHeading: string;
  /** `adds` in words, `xp` until that level. */
  nextAdds: (level: number, adds: string, xp: number) => string;
  complete: (level: number) => string;
  reviewWaits: string;
}

const MESSAGES: Record<Locale, IslandMessages> = {
  en: {
    heading: 'Your island',
    loading: 'Loading your island…',
    failed: 'Your island cannot be shown right now. Your XP is safe, and the rest of the site works as usual.',
    retry: 'Try again',
    week: (n, dates) => `Week ${n}, ${dates}`,
    level: (n) => `Level ${n}`,
    toNextLevel: (xp, needed, level) => `${xp} / ${needed} XP to level ${level}`,
    highestLevel: (xp) => `${xp} XP, highest level reached`,
    daysLeft: (n) => `${n <= 0 ? 'Last day' : n === 1 ? '1 day left' : `${n} days left`} of this week’s island`,
    levelProgress: 'Progress to the next level',
    today: 'Today',
    ofGoal: (goal) => `of ${goal} XP`,
    howHeading: 'How you earn XP',
    how: (max) => [
      'Finish a lesson: 10 XP',
      'Solve an exercise: 3 XP, and 2 XP when you solve it again in a later week',
      'Pass an exam: 30 XP, or 10 XP for taking it',
      'Become strong in a topic: 15 XP, once for each topic',
      'Unlock an achievement: 20 XP',
      `Focus time gives 1 XP for every 3 minutes, and a finished planner item 2 XP. ${max === undefined ? 'Together they have a limit for each day.' : `Together they give at most ${max} XP a day.`}`,
    ],
    weekIsland: 'The island of this week',
    sceneLoading: 'Loading the 3D view…',
    noScene: 'The 3D island cannot be shown in this browser. The list has the same landmarks and links.',
    scene: 'The island in 3D. Arrow keys turn it, plus and minus zoom. The list of landmarks has the same content.',
    turnLeft: 'Turn left',
    turnRight: 'Turn right',
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    earlierLevel: 'Earlier level',
    laterLevel: 'Later level',
    levelNow: (n) => `Level ${n}, now`,
    now: 'Now',
    levelEarlier: (n) => `Level ${n}, earlier`,
    landmarks: (n) => `Landmarks this week (${n})`,
    landmarksHint: 'Choose a landmark on the island or in this list. It grows with your XP and turns gold when you are strong in the topic.',
    xpThisWeek: (xp) => `${xp} XP this week.`,
    strong: 'Strong',
    strongMeans: 'You are strong in this topic, so the landmark is gold.',
    practise: 'Practise',
    readLesson: 'Read the lesson',
    emptyHeading: 'A new week, a new island',
    empty: 'You have no XP this week yet. Your first lesson or solved exercise puts a landmark on the island.',
    focusHeading: 'Focus timer',
    focusClock: 'Focus',
    focusMinutes: 'Minutes',
    focusTopic: 'Topic (optional)',
    noTopic: 'No topic',
    focusStart: 'Start',
    focusEnd: 'End now',
    endsAt: (time) => `The session is running. It ends by itself at ${time}.`,
    timeUp: 'Time is up. Getting your XP…',
    focusResult: (minutes, xp) => `Session finished: ${minutes} min gave ${xp} XP.`,
    focusLimit: 'You have reached today’s limit of XP for focus time and planner items. More focus time still counts as study time.',
    focusToday: (minutes, xp, max) => `Today: ${minutes} min of focus. ${xp} of at most ${max} XP from focus time and planner items.`,
    running: 'You already have a session running, so no new one was started.',
    close: 'Close',
    startFailed: 'The timer could not be started. Try again.',
    endFailed: 'The session could not be ended. Try again, or let it end by itself.',
    stuck: 'Time is up, but your XP cannot be shown right now. The session is not lost.',
    goalHeading: 'Daily goal',
    goalNote: 'A new goal counts from the next island.',
    goalNoteNow: 'You have no XP this week yet, so a new goal counts from now.',
    goalSaved: 'Your goal is saved.',
    goalFailed: 'Your goal could not be saved. Try again.',
    picture: (level) => `Picture of your island at level ${level}`,
    xpComing: 'XP is on its way…',
    xpGained: (xp) => `+${xp} XP on your island`,
    xpNone: 'No new XP yet. The same exercise gives XP once a week.',
    nextHeading: 'Next on your island',
    nextAdds: (level, adds, xp) => `Level ${level} adds ${adds}. ${xp} XP to go.`,
    complete: (level) => `You have reached level ${level}. Everything on this week’s island is built.`,
    reviewWaits: 'Your finished week is waiting for you.',
  },
  sv: {
    heading: 'Din ö',
    loading: 'Laddar din ö…',
    failed: 'Din ö kan inte visas just nu. Dina XP är sparade och resten av sidan fungerar som vanligt.',
    retry: 'Försök igen',
    week: (n, dates) => `Vecka ${n}, ${dates}`,
    level: (n) => `Nivå ${n}`,
    toNextLevel: (xp, needed, level) => `${xp} / ${needed} XP till nivå ${level}`,
    highestLevel: (xp) => `${xp} XP, högsta nivån`,
    daysLeft: (n) => `${n <= 0 ? 'Sista dagen' : n === 1 ? '1 dag kvar' : `${n} dagar kvar`} på veckans ö`,
    levelProgress: 'Framsteg till nästa nivå',
    today: 'I dag',
    ofGoal: (goal) => `av ${goal} XP`,
    howHeading: 'Så får du XP',
    how: (max) => [
      'Gör klart en lektion: 10 XP',
      'Lös en övning: 3 XP, och 2 XP när du löser den igen en senare vecka',
      'Klara ett prov: 30 XP, eller 10 XP för att du gjorde det',
      'Bli stark i ett ämne: 15 XP, en gång per ämne',
      'Lås upp en utmärkelse: 20 XP',
      `Fokustid ger 1 XP för var tredje minut och en avklarad punkt i planeringen 2 XP. ${max === undefined ? 'Tillsammans har de en gräns per dag.' : `Tillsammans ger de högst ${max} XP per dag.`}`,
    ],
    weekIsland: 'Veckans ö',
    sceneLoading: 'Laddar 3D-vyn…',
    noScene: '3D-ön kan inte visas i den här webbläsaren. Listan har samma landmärken och länkar.',
    scene: 'Ön i 3D. Piltangenterna vrider den, plus och minus zoomar. Listan med landmärken har samma innehåll.',
    turnLeft: 'Vrid åt vänster',
    turnRight: 'Vrid åt höger',
    zoomIn: 'Zooma in',
    zoomOut: 'Zooma ut',
    earlierLevel: 'Tidigare nivå',
    laterLevel: 'Senare nivå',
    levelNow: (n) => `Nivå ${n}, nu`,
    now: 'Nu',
    levelEarlier: (n) => `Nivå ${n}, tidigare`,
    landmarks: (n) => `Veckans landmärken (${n})`,
    landmarksHint: 'Välj ett landmärke på ön eller i listan. Det växer med dina XP och blir guld när du är stark i ämnet.',
    xpThisWeek: (xp) => `${xp} XP den här veckan.`,
    strong: 'Stark',
    strongMeans: 'Du är stark i ämnet, så landmärket är av guld.',
    practise: 'Öva',
    readLesson: 'Läs lektionen',
    emptyHeading: 'En ny vecka, en ny ö',
    empty: 'Du har inga XP den här veckan än. Din första lektion eller lösta övning ger ön ett landmärke.',
    focusHeading: 'Fokustimer',
    focusClock: 'Fokus',
    focusMinutes: 'Minuter',
    focusTopic: 'Ämne (valfritt)',
    noTopic: 'Inget ämne',
    focusStart: 'Starta',
    focusEnd: 'Avsluta nu',
    endsAt: (time) => `Passet är i gång. Det slutar av sig självt ${time}.`,
    timeUp: 'Tiden är ute. Hämtar dina XP…',
    focusResult: (minutes, xp) => `Passet är klart: ${minutes} min gav ${xp} XP.`,
    focusLimit: 'Du har nått dagens gräns för XP från fokustid och planering. Mer fokustid räknas ändå som studietid.',
    focusToday: (minutes, xp, max) => `I dag: ${minutes} min fokus. ${xp} av högst ${max} XP från fokustid och planering.`,
    running: 'Du har redan ett pass i gång, så inget nytt startades.',
    close: 'Stäng',
    startFailed: 'Timern kunde inte startas. Försök igen.',
    endFailed: 'Passet kunde inte avslutas. Försök igen, eller låt det sluta av sig självt.',
    stuck: 'Tiden är ute, men dina XP kan inte visas just nu. Passet har inte gått förlorat.',
    goalHeading: 'Dagligt mål',
    goalNote: 'Ett nytt mål gäller från nästa ö.',
    goalNoteNow: 'Du har inga XP den här veckan än, så ett nytt mål gäller från nu.',
    goalSaved: 'Ditt mål är sparat.',
    goalFailed: 'Ditt mål kunde inte sparas. Försök igen.',
    picture: (level) => `Bild av din ö på nivå ${level}`,
    xpComing: 'XP är på väg…',
    xpGained: (xp) => `+${xp} XP på din ö`,
    xpNone: 'Inga nya XP än. Samma övning ger XP en gång i veckan.',
    nextHeading: 'Nästa på din ö',
    nextAdds: (level, adds, xp) => `Nivå ${level} ger ${adds}. ${xp} XP kvar.`,
    complete: (level) => `Du har nått nivå ${level}. Allt på veckans ö är byggt.`,
    reviewWaits: 'Din färdiga vecka väntar på dig.',
  },
};

export function islandMessages(locale: Locale): IslandMessages {
  return MESSAGES[locale];
}
