import type { Locale } from '../../i18n/config';
import type { ItemType } from './api';

export interface PlannerMessages {
  heading: string;
  habitsHeading: string;
  streak: (current: number, longest: number) => string;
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
  invalid: string;
  loading: string;
  unavailable: string;
}

const MESSAGES: Record<Locale, PlannerMessages> = {
  en: {
    heading: 'Planner',
    habitsHeading: 'Study chain',
    streak: (c, l) => `${c} days in a row (longest ${l})`,
    dayActive: (d) => `${d}: studied`,
    dayIdle: (d) => `${d}: no study`,
    noHabits: 'Study on a day to start your chain.',
    itemsHeading: 'Coming up',
    noItems: 'Nothing planned yet.',
    newItem: 'Add to planner',
    type: 'Type',
    types: { task: 'Task', deadline: 'Deadline', examDate: 'Exam date', studySession: 'Study session' },
    title: 'Title',
    due: 'Date and time',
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
    invalid: 'Fill in a title and a valid date and time.',
    loading: 'Loading your planner…',
    unavailable: 'Your planner is not available right now. Lessons and exams work as usual.',
  },
  sv: {
    heading: 'Planering',
    habitsHeading: 'Studiekedja',
    streak: (c, l) => `${c} dagar i rad (längsta ${l})`,
    dayActive: (d) => `${d}: pluggat`,
    dayIdle: (d) => `${d}: inget pluggat`,
    noHabits: 'Plugga en dag för att starta din kedja.',
    itemsHeading: 'På gång',
    noItems: 'Inget planerat än.',
    newItem: 'Lägg till i planeringen',
    type: 'Typ',
    types: { task: 'Uppgift', deadline: 'Deadline', examDate: 'Provdatum', studySession: 'Studiepass' },
    title: 'Titel',
    due: 'Datum och tid',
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
    invalid: 'Fyll i en titel och ett giltigt datum och klockslag.',
    loading: 'Laddar din planering…',
    unavailable: 'Planeringen är inte tillgänglig just nu. Lektioner och prov fungerar som vanligt.',
  },
};

export function plannerMessages(locale: Locale): PlannerMessages {
  return MESSAGES[locale];
}
