import type { Locale } from '../../i18n/config';
import type { ItemType } from './api';

export interface PlannerMessages {
  heading: string;
  habitsHeading: string;
  streak: (current: number) => string;
  longest: (days: number) => string;
  dayActive: (date: string) => string;
  dayIdle: (date: string) => string;
  noHabits: string;
  itemsHeading: string;
  noItems: string;
  newItem: string;
  type: string;
  types: Record<ItemType, string>;
  title: string;
  due: string;
  course: string;
  noCourse: string;
  unlistedCourse: string;
  reminder: string;
  reminders: Record<'none' | '60' | '1440', string>;
  byEmail: string;
  add: string;
  save: string;
  cancel: string;
  edit: string;
  remove: string;
  complete: string;
  completed: string;
  overdue: string;
  failed: string;
  /** Said after a change, with the title of the item. */
  did: Record<'added' | 'saved' | 'done' | 'deleted', (title: string) => string>;
  invalid: string;
  loading: string;
  unavailable: string;
  partial: string;
  feedHeading: string;
  feedIntro: string;
  feedPrivate: string;
  feedExists: string;
  feedCreated: (date: string) => string;
  feedOnce: string;
  feedLabel: string;
  feedCreate: string;
  feedReplace: string;
  feedCopy: string;
  feedCopied: string;
  feedCopyByHand: string;
  feedHide: string;
  feedRemove: string;
  feedRemoved: string;
  feedCreateFailed: string;
  feedUnavailable: string;
  retry: string;
}

const MESSAGES: Record<Locale, PlannerMessages> = {
  en: {
    heading: 'Planner',
    habitsHeading: 'Study chain',
    streak: (c) => (c === 1 ? 'study day in your streak' : 'study days in your streak'),
    longest: (d) => `Longest ${d}`,
    dayActive: (d) => `${d}: studied`,
    dayIdle: (d) => `${d}: no study`,
    noHabits: 'Study on a day to start your chain.',
    itemsHeading: 'Coming up',
    noItems: 'Nothing planned yet. Start with your next exam or a task for this week.',
    newItem: 'Add to planner',
    type: 'Type',
    types: { task: 'Task', deadline: 'Deadline', examDate: 'Exam date', studySession: 'Study session' },
    title: 'Title',
    due: 'Date and time',
    course: 'Course (optional)',
    noCourse: 'No course chosen',
    unlistedCourse: 'Your chosen course (not in this list)',
    reminder: 'Reminder',
    reminders: { none: 'No reminder', '60': '1 hour before', '1440': '1 day before' },
    byEmail: 'Also by email',
    add: 'Add',
    save: 'Save',
    cancel: 'Cancel',
    edit: 'Edit',
    remove: 'Delete',
    complete: 'Mark done',
    completed: 'Done',
    overdue: 'Overdue',
    failed: 'That did not work. Try again.',
    did: { added: (t) => `Added: ${t}`, saved: (t) => `Saved: ${t}`, done: (t) => `Marked as done: ${t}`, deleted: (t) => `Deleted: ${t}` },
    invalid: 'Fill in a title and a valid date and time.',
    loading: 'Loading your planner…',
    unavailable: 'Your planner is not available right now. Lessons and exams work as usual.',
    partial: 'This list is not complete. We could not load everything in your planner. Reload the page to try again.',
    feedHeading: 'Calendar link',
    feedIntro: 'See your planner in Google Calendar, Apple Calendar or Outlook. Create a link and add it there as a calendar subscription.',
    feedPrivate: 'The link is secret. Anyone who has it can read the titles, types and times in your planner, so do not share it.',
    feedExists: 'You have a calendar link. We cannot show it again. If you create a new link, the old one stops working within 15 minutes.',
    feedCreated: (d) => `Created ${d}.`,
    feedOnce: 'Copy the link now. It is shown only this once.',
    feedLabel: 'Your calendar link',
    feedCreate: 'Create link',
    feedReplace: 'Create a new link',
    feedCopy: 'Copy link',
    feedCopied: 'Link copied.',
    feedCopyByHand: 'The browser could not copy the link. Select it and copy it yourself.',
    feedHide: 'Hide link',
    feedRemove: 'Remove link',
    feedRemoved: 'Link removed. It stops working within 15 minutes.',
    feedCreateFailed: 'We could not show you a new link. Create a new one. It replaces any link you already have.',
    feedUnavailable: 'The calendar link is not available right now. The rest of your planner works as usual.',
    retry: 'Try again',
  },
  sv: {
    heading: 'Planering',
    habitsHeading: 'Studiekedja',
    streak: (c) => (c === 1 ? 'studiedag i din svit' : 'studiedagar i din svit'),
    longest: (d) => `Längsta ${d}`,
    dayActive: (d) => `${d}: pluggat`,
    dayIdle: (d) => `${d}: inget pluggat`,
    noHabits: 'Plugga en dag för att starta din kedja.',
    itemsHeading: 'På gång',
    noItems: 'Inget planerat än. Börja med ditt nästa prov eller en uppgift för veckan.',
    newItem: 'Lägg till i planeringen',
    type: 'Typ',
    types: { task: 'Uppgift', deadline: 'Deadline', examDate: 'Provdatum', studySession: 'Studiepass' },
    title: 'Titel',
    due: 'Datum och tid',
    course: 'Kurs (valfritt)',
    noCourse: 'Ingen kurs vald',
    unlistedCourse: 'Din valda kurs (finns inte i listan)',
    reminder: 'Påminnelse',
    reminders: { none: 'Ingen påminnelse', '60': '1 timme innan', '1440': '1 dag innan' },
    byEmail: 'Även via e-post',
    add: 'Lägg till',
    save: 'Spara',
    cancel: 'Avbryt',
    edit: 'Ändra',
    remove: 'Ta bort',
    complete: 'Markera klar',
    completed: 'Klar',
    overdue: 'Försenad',
    failed: 'Det gick inte. Försök igen.',
    did: { added: (t) => `Tillagd: ${t}`, saved: (t) => `Sparad: ${t}`, done: (t) => `Markerad som klar: ${t}`, deleted: (t) => `Borttagen: ${t}` },
    invalid: 'Fyll i en titel och ett giltigt datum och klockslag.',
    loading: 'Laddar din planering…',
    unavailable: 'Planeringen är inte tillgänglig just nu. Lektioner och prov fungerar som vanligt.',
    partial: 'Listan är inte komplett. Vi kunde inte ladda allt i din planering. Ladda om sidan för att försöka igen.',
    feedHeading: 'Kalenderlänk',
    feedIntro: 'Se din planering i Google Kalender, Apple Kalender eller Outlook. Skapa en länk och lägg till den där som en kalenderprenumeration.',
    feedPrivate: 'Länken är hemlig. Alla som har den kan läsa titlar, typer och tider i din planering, så dela den inte.',
    feedExists: 'Du har en kalenderlänk. Vi kan inte visa den igen. Om du skapar en ny länk slutar den gamla att fungera inom 15 minuter.',
    feedCreated: (d) => `Skapad ${d}.`,
    feedOnce: 'Kopiera länken nu. Den visas bara den här gången.',
    feedLabel: 'Din kalenderlänk',
    feedCreate: 'Skapa länk',
    feedReplace: 'Skapa en ny länk',
    feedCopy: 'Kopiera länk',
    feedCopied: 'Länken är kopierad.',
    feedCopyByHand: 'Webbläsaren kunde inte kopiera länken. Markera den och kopiera själv.',
    feedHide: 'Dölj länk',
    feedRemove: 'Ta bort länk',
    feedRemoved: 'Länken är borttagen. Den slutar fungera inom 15 minuter.',
    feedCreateFailed: 'Vi kunde inte visa en ny länk. Skapa en ny. Den ersätter en länk du redan har.',
    feedUnavailable: 'Kalenderlänken är inte tillgänglig just nu. Resten av planeringen fungerar som vanligt.',
    retry: 'Försök igen',
  },
};

export function plannerMessages(locale: Locale): PlannerMessages {
  return MESSAGES[locale];
}
