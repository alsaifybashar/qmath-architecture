import type { Locale } from '../../i18n/config';

export interface NoteMessages {
  pageTitle: string;
  pageLink: string;
  empty: string;
  toCourses: string;
  more: string;
  loading: string;
  loadFailed: string;
  retry: string;
  /** Instead of the title of a lesson that is not published in this language. */
  noLesson: string;
  bookmark: string;
  bookmarkFailed: string;
  label: string;
  hint: string;
  edit: string;
  write: string;
  save: string;
  saving: string;
  saved: string;
  removed: string;
  unsaved: string;
  tooLong: (count: string, max: string) => string;
  saveFailed: string;
  saveNoLesson: string;
  signedOut: string;
  /** Only when this tab does keep the text. */
  kept: string;
  conflict: string;
  conflictRemoved: string;
  keepMine: string;
  useOther: string;
}

const MESSAGES: Record<Locale, NoteMessages> = {
  en: {
    pageTitle: 'Notes and bookmarks',
    pageLink: 'Your notes and bookmarks',
    empty: 'You have no notes or bookmarks yet. You add them at the end of a lesson.',
    toCourses: 'Go to the courses',
    more: 'Show more',
    loading: 'Loading…',
    loadFailed: 'Your notes could not be loaded. Check your connection and try again.',
    retry: 'Try again',
    noLesson: 'A lesson that is not published in English now',
    bookmark: 'Bookmark',
    bookmarkFailed: 'The bookmark could not be changed. Try again.',
    label: 'Your note',
    hint: 'Other students cannot see your note. Plain text, at most 4,000 characters.',
    edit: 'Edit the note',
    write: 'Write a note',
    save: 'Save the note',
    saving: 'Saving…',
    saved: 'Saved.',
    removed: 'The note is removed.',
    unsaved: 'Not saved yet.',
    tooLong: (count, max) => `The note has ${count} characters. It can have at most ${max}, so shorten it and save again.`,
    saveFailed: 'The note could not be saved. Check your connection and try again.',
    saveNoLesson: 'The lesson is no longer published, so a new note cannot be saved.',
    signedOut: 'You are signed out. Sign in again to save your note.',
    kept: 'Your text is kept in this tab.',
    conflict: 'The note was changed in another tab or on another device, so your text is not saved. The other text:',
    conflictRemoved: 'The note was removed in another tab or on another device, so your text is not saved.',
    keepMine: 'Save my text instead',
    useOther: 'Discard my text',
  },
  sv: {
    pageTitle: 'Anteckningar och bokmärken',
    pageLink: 'Dina anteckningar och bokmärken',
    empty: 'Du har inga anteckningar eller bokmärken än. Du lägger till dem i slutet av en lektion.',
    toCourses: 'Gå till kurserna',
    more: 'Visa fler',
    loading: 'Laddar…',
    loadFailed: 'Dina anteckningar kunde inte laddas. Kontrollera anslutningen och försök igen.',
    retry: 'Försök igen',
    noLesson: 'En lektion som inte är publicerad på svenska just nu',
    bookmark: 'Bokmärke',
    bookmarkFailed: 'Bokmärket kunde inte ändras. Försök igen.',
    label: 'Din anteckning',
    hint: 'Andra studenter kan inte se din anteckning. Vanlig text, högst 4 000 tecken.',
    edit: 'Ändra anteckningen',
    write: 'Skriv en anteckning',
    save: 'Spara anteckningen',
    saving: 'Sparar…',
    saved: 'Sparat.',
    removed: 'Anteckningen är borttagen.',
    unsaved: 'Inte sparat än.',
    tooLong: (count, max) => `Anteckningen har ${count} tecken. Den kan ha högst ${max}, så korta den och spara igen.`,
    saveFailed: 'Anteckningen kunde inte sparas. Kontrollera anslutningen och försök igen.',
    saveNoLesson: 'Lektionen är inte längre publicerad, så en ny anteckning kan inte sparas.',
    signedOut: 'Du är utloggad. Logga in igen för att spara din anteckning.',
    kept: 'Din text finns kvar i den här fliken.',
    conflict: 'Anteckningen har ändrats i en annan flik eller på en annan enhet, så din text är inte sparad. Den andra texten:',
    conflictRemoved: 'Anteckningen har tagits bort i en annan flik eller på en annan enhet, så din text är inte sparad.',
    keepMine: 'Spara min text i stället',
    useOther: 'Kasta min text',
  },
};

export const noteMessages = (locale: Locale): NoteMessages => MESSAGES[locale];
