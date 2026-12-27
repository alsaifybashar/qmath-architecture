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
  todayXp: (xp: number, goal: number) => string;
  howHeading: string;
  /** `selfReportedMax` is the most XP a day for what students report themselves. */
  how: (selfReportedMax: number) => string[];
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
  levelEarlier: (n: number) => string;
  landmarks: string;
  landmarksHint: string;
  choose: string;
  xpThisWeek: (xp: number) => string;
  strong: string;
  strongMeans: string;
  practise: string;
  readLesson: string;
  emptyHeading: string;
  empty: string;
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
    daysLeft: (n) => (n <= 0 ? 'Last day' : n === 1 ? '1 day left' : `${n} days left`),
    levelProgress: 'Progress to the next level',
    today: 'Today',
    todayXp: (xp, goal) => `${xp} of ${goal} XP`,
    howHeading: 'How you earn XP',
    how: (max) => [
      'Finish a lesson: 10 XP',
      'Solve an exercise: 3 XP, and 2 XP when you solve it again in a later week',
      'Pass an exam: 30 XP, or 10 XP for taking it',
      'Become strong in a topic: 15 XP, once for each topic',
      'Unlock an achievement: 20 XP',
      `Focus time gives 1 XP for every 3 minutes, and a finished planner item 2 XP. Together they give at most ${max} XP a day.`,
    ],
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
    levelEarlier: (n) => `Level ${n}, earlier`,
    landmarks: 'Landmarks',
    landmarksHint: 'Each topic you study this week is a landmark. It grows with your XP and turns gold when you are strong in the topic.',
    choose: 'Choose a landmark on the island or in the list.',
    xpThisWeek: (xp) => `${xp} XP this week.`,
    strong: 'Strong',
    strongMeans: 'You are strong in this topic, so the landmark is gold.',
    practise: 'Practise',
    readLesson: 'Read the lesson',
    emptyHeading: 'A new week, a new island',
    empty: 'You have no XP this week yet. Your first lesson or solved exercise puts a landmark on the island.',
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
    daysLeft: (n) => (n <= 0 ? 'Sista dagen' : n === 1 ? '1 dag kvar' : `${n} dagar kvar`),
    levelProgress: 'Framsteg till nästa nivå',
    today: 'I dag',
    todayXp: (xp, goal) => `${xp} av ${goal} XP`,
    howHeading: 'Så får du XP',
    how: (max) => [
      'Gör klart en lektion: 10 XP',
      'Lös en övning: 3 XP, och 2 XP när du löser den igen en senare vecka',
      'Klara ett prov: 30 XP, eller 10 XP för att du gjorde det',
      'Bli stark i ett ämne: 15 XP, en gång per ämne',
      'Lås upp en utmärkelse: 20 XP',
      `Fokustid ger 1 XP för var tredje minut och en avklarad punkt i planeringen 2 XP. Tillsammans ger de högst ${max} XP per dag.`,
    ],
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
    levelEarlier: (n) => `Nivå ${n}, tidigare`,
    landmarks: 'Landmärken',
    landmarksHint: 'Varje ämne du pluggar den här veckan är ett landmärke. Det växer med dina XP och blir guld när du är stark i ämnet.',
    choose: 'Välj ett landmärke på ön eller i listan.',
    xpThisWeek: (xp) => `${xp} XP den här veckan.`,
    strong: 'Stark',
    strongMeans: 'Du är stark i ämnet, så landmärket är av guld.',
    practise: 'Öva',
    readLesson: 'Läs lektionen',
    emptyHeading: 'En ny vecka, en ny ö',
    empty: 'Du har inga XP den här veckan än. Din första lektion eller lösta övning ger ön ett landmärke.',
  },
};

export function islandMessages(locale: Locale): IslandMessages {
  return MESSAGES[locale];
}
