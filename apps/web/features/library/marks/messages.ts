import type { Locale } from '../../../i18n/config';
import type { EditorMessages } from '../../notes/messages';
import type { Colour } from './api';

export interface MarkMessages {
  hint: string;
  /** Only where a finger is the pointer. */
  tapHint: string;
  visitor: string;
  signIn: string;
  colours: Record<Colour, string>;
  /** The name of the panel with the choices. */
  choices: string;
  comment: string;
  close: string;
  remove: string;
  nextHere: (at: number, count: number) => string;
  yourMarks: string;
  /** `count` is undefined while it is not known. */
  marks: (count: number | undefined) => string;
  none: string;
  bookmark: string;
  markParagraph: string;
  /** After `markParagraph`, for a paragraph with marks. */
  hasMarks: (colours: string) => string;
  textChanged: string;
  formula: string;
  notSaved: string;
  loading: string;
  loadFailed: string;
  /** The first try has failed, and the page is still trying. */
  loadSlow: string;
  allNotes: string;
  retry: string;
  saveNow: string;
  saving: string;
  waiting: (count: number) => string;
  failed: (count: number) => string;
  /** What waits in this tab from other sections, and the link to it. */
  elsewhere: (count: number) => string;
  toNotes: string;
  gone: string;
  commentChanged: string;
  open: string;
  signedOut: string;
  marked: (colour: string) => string;
  saved: string;
  removed: string;
  undo: string;
  removeFailed: string;
  removeChanged: string;
  colourFailed: string;
  bookmarkOn: string;
  bookmarkOff: string;
  bookmarkFailed: string;
  editor: EditorMessages;
  continueReading: string;
  startReading: string;
  /** Before the name of the section. */
  youAreIn: string;
  /** The heading of the marks on the page with all notes. */
  books: string;
  noneInBooks: string;
  toLibrary: string;
  listFailed: string;
  more: string;
  bookGone: string;
}

const MESSAGES: Record<Locale, MarkMessages> = {
  en: {
    hint: 'Select text to highlight it or write a comment. Only you can see your marks.',
    tapHint: 'You can also tap a paragraph to mark all of it.',
    visitor: 'To highlight text, write comments and set bookmarks, you need an account.',
    signIn: 'Sign in',
    colours: { important: 'Important', unsure: 'Unsure', learned: 'Understood' },
    choices: 'Mark the text',
    comment: 'Comment',
    close: 'Close',
    remove: 'Remove',
    nextHere: (at, count) => `Mark ${at} of ${count} here. Show the next`,
    yourMarks: 'Your marks',
    marks: (count) => (count === undefined ? 'Marks' : `Marks ${count}`),
    none: 'No marks in this section yet.',
    bookmark: 'Bookmark',
    markParagraph: 'Mark this paragraph',
    hasMarks: (colours) => `Marked: ${colours}`,
    textChanged: 'The text has changed, so this mark has no place in the book now.',
    formula: '[formula]',
    notSaved: 'Not saved yet',
    loading: 'Loading…',
    loadFailed: 'Your marks could not be loaded, and new ones cannot be saved right now. You can go on reading.',
    loadSlow: 'Your marks have not loaded yet. The page is still trying, and you can go on reading.',
    allNotes: 'All your marks and notes',
    retry: 'Try again',
    saveNow: 'Save now',
    saving: 'Saving…',
    waiting: (count) => (count === 1 ? 'One mark is not saved yet.' : `${count} marks are not saved yet.`),
    failed: (count) => `${count === 1 ? 'One mark' : `${count} marks`} could not be saved. Check your connection and try again.`,
    elsewhere: (count) => (count === 1 ? 'One mark in another section is not saved yet.' : `${count} marks in other sections are not saved yet.`),
    toNotes: 'Go to your notes',
    gone: 'The mark was removed in another tab or on another device. You can save it again.',
    commentChanged: 'The comment was changed in another tab or on another device. Open the mark and save to choose which text to keep.',
    open: 'Open the mark',
    signedOut: 'You are signed out. Sign in again to see and save your marks.',
    marked: (colour) => `Marked: ${colour}.`,
    saved: 'Saved.',
    removed: 'The mark is removed.',
    undo: 'Undo',
    removeFailed: 'The mark could not be removed. Check your connection and try again.',
    removeChanged: 'The comment was changed in another tab or on another device, so the mark is not removed. Read the new comment first.',
    colourFailed: 'The mark could not be changed. Check your connection and try again.',
    bookmarkOn: 'The section has a bookmark.',
    bookmarkOff: 'The bookmark is removed.',
    bookmarkFailed: 'The bookmark could not be changed. Check your connection and try again.',
    editor: {
      label: 'Your comment',
      save: 'Save',
      saving: 'Saving…',
      saved: 'Saved.',
      removed: 'The comment is removed.',
      unsaved: 'Not saved yet.',
      tooLong: (count, max) => `The comment has ${count} characters. It can have at most ${max}, so shorten it and save again.`,
      saveFailed: 'This could not be saved. Check your connection and try again.',
      saveGone: 'The mark was removed in another tab or on another device. Save again to put it back.',
      signedOut: 'You are signed out. Sign in again to save this.',
      kept: 'It is kept in this tab.',
      notKept: 'This browser cannot keep your text. It is lost if you leave this page before it is saved, so copy it first.',
      conflict: 'The comment was changed in another tab or on another device, so your text is not saved. The other text:',
      conflictRemoved: 'The comment was removed in another tab or on another device, so your text is not saved.',
      keepMine: 'Save my text instead',
      useOther: 'Discard my text',
    },
    continueReading: 'Continue reading',
    startReading: 'Start reading',
    youAreIn: 'You are in',
    books: 'Books',
    noneInBooks: 'You have no marks in books yet. Select text in a book to mark it.',
    toLibrary: 'Go to the library',
    listFailed: 'Your marks could not be loaded. Check your connection and try again.',
    more: 'Show more marks',
    bookGone: 'This book is no longer in the library.',
  },
  sv: {
    hint: 'Markera text för att stryka under eller skriva en kommentar. Bara du ser dina markeringar.',
    tapHint: 'Du kan också trycka på ett stycke för att markera hela.',
    visitor: 'För att stryka under, skriva kommentarer och sätta bokmärken behöver du ett konto.',
    signIn: 'Logga in',
    colours: { important: 'Viktigt', unsure: 'Osäker', learned: 'Förstått' },
    choices: 'Markera texten',
    comment: 'Kommentar',
    close: 'Stäng',
    remove: 'Ta bort',
    nextHere: (at, count) => `Markering ${at} av ${count} här. Visa nästa`,
    yourMarks: 'Dina markeringar',
    marks: (count) => (count === undefined ? 'Markeringar' : `Markeringar ${count}`),
    none: 'Inga markeringar i avsnittet än.',
    bookmark: 'Bokmärke',
    markParagraph: 'Markera stycket',
    hasMarks: (colours) => `Markerat: ${colours}`,
    textChanged: 'Texten har ändrats, så markeringen har ingen plats i boken just nu.',
    formula: '[formel]',
    notSaved: 'Inte sparad än',
    loading: 'Laddar…',
    loadFailed: 'Dina markeringar kunde inte laddas, och nya kan inte sparas just nu. Du kan läsa vidare.',
    loadSlow: 'Dina markeringar har inte laddats än. Sidan försöker fortfarande, och du kan läsa vidare.',
    allNotes: 'Alla dina markeringar och anteckningar',
    retry: 'Försök igen',
    saveNow: 'Spara nu',
    saving: 'Sparar…',
    waiting: (count) => (count === 1 ? 'En markering är inte sparad än.' : `${count} markeringar är inte sparade än.`),
    failed: (count) => `${count === 1 ? 'En markering' : `${count} markeringar`} kunde inte sparas. Kontrollera anslutningen och försök igen.`,
    elsewhere: (count) => (count === 1 ? 'En markering i ett annat avsnitt är inte sparad än.' : `${count} markeringar i andra avsnitt är inte sparade än.`),
    toNotes: 'Gå till dina anteckningar',
    gone: 'Markeringen har tagits bort i en annan flik eller på en annan enhet. Du kan spara den igen.',
    commentChanged: 'Kommentaren har ändrats i en annan flik eller på en annan enhet. Öppna markeringen och spara för att välja vilken text du vill behålla.',
    open: 'Öppna markeringen',
    signedOut: 'Du är utloggad. Logga in igen för att se och spara dina markeringar.',
    marked: (colour) => `Markerat: ${colour}.`,
    saved: 'Sparat.',
    removed: 'Markeringen är borttagen.',
    undo: 'Ångra',
    removeFailed: 'Markeringen kunde inte tas bort. Kontrollera anslutningen och försök igen.',
    removeChanged: 'Kommentaren har ändrats i en annan flik eller på en annan enhet, så markeringen är inte borttagen. Läs den nya kommentaren först.',
    colourFailed: 'Markeringen kunde inte ändras. Kontrollera anslutningen och försök igen.',
    bookmarkOn: 'Avsnittet har ett bokmärke.',
    bookmarkOff: 'Bokmärket är borttaget.',
    bookmarkFailed: 'Bokmärket kunde inte ändras. Kontrollera anslutningen och försök igen.',
    editor: {
      label: 'Din kommentar',
      save: 'Spara',
      saving: 'Sparar…',
      saved: 'Sparat.',
      removed: 'Kommentaren är borttagen.',
      unsaved: 'Inte sparat än.',
      tooLong: (count, max) => `Kommentaren har ${count} tecken. Den kan ha högst ${max}, så korta den och spara igen.`,
      saveFailed: 'Det här kunde inte sparas. Kontrollera anslutningen och försök igen.',
      saveGone: 'Markeringen har tagits bort i en annan flik eller på en annan enhet. Spara igen för att lägga tillbaka den.',
      signedOut: 'Du är utloggad. Logga in igen för att spara det här.',
      kept: 'Det finns kvar i den här fliken.',
      notKept: 'Webbläsaren kan inte behålla din text. Den försvinner om du lämnar sidan innan den är sparad, så kopiera den först.',
      conflict: 'Kommentaren har ändrats i en annan flik eller på en annan enhet, så din text är inte sparad. Den andra texten:',
      conflictRemoved: 'Kommentaren har tagits bort i en annan flik eller på en annan enhet, så din text är inte sparad.',
      keepMine: 'Spara min text i stället',
      useOther: 'Kasta min text',
    },
    continueReading: 'Fortsätt läsa',
    startReading: 'Börja läsa',
    youAreIn: 'Du är i',
    books: 'Böcker',
    noneInBooks: 'Du har inga markeringar i böcker än. Markera text i en bok för att stryka under.',
    toLibrary: 'Gå till biblioteket',
    listFailed: 'Dina markeringar kunde inte laddas. Kontrollera anslutningen och försök igen.',
    more: 'Visa fler markeringar',
    bookGone: 'Boken finns inte längre i biblioteket.',
  },
};

export const markMessages = (locale: Locale): MarkMessages => MESSAGES[locale];
