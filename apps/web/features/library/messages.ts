import type { Locale } from '../../i18n/config';
import type { Subject } from './books';

export interface LibraryMessages {
  heading: string;
  allBooks: string;
  loading: string;
  loadFailed: string;
  noBooks: string;
  bookNotFound: string;
  sectionNotFound: string;
  subjects: Record<Subject, string>;
  /** `lang` is the language of the book. */
  inLanguage: (lang: string) => string;
  bookIn: (lang: string) => string;
  search: string;
  /** What the search looks in: the books are long, so their text is not in its files. */
  searchHint: string;
  results: string;
  /** Only the first `shown` are on the page. */
  found: (count: number, shown: number) => string;
  /** Some book could not be searched. */
  searchFailed: string;
  term: string;
  startReading: string;
  contents: string;
  close: string;
  skip: string;
  /** Begins with what the button shows. */
  smaller: string;
  larger: string;
  textSize: (percent: number) => string;
  previous: string;
  next: string;
  pager: string;
  about: string;
  licence: string;
  fetched: (date: string) => string;
  changed: string;
}

const language = (locale: Locale, lang: string) => new Intl.DisplayNames([locale], { type: 'language' }).of(lang) ?? lang;

const MESSAGES: Record<Locale, LibraryMessages> = {
  en: {
    heading: 'Library',
    allBooks: 'All books',
    loading: 'Loading…',
    loadFailed: 'This content could not be loaded. Check your connection and reload the page.',
    noBooks: 'There are no books here yet.',
    bookNotFound: 'This book could not be found.',
    sectionNotFound: 'This section could not be found in the book.',
    subjects: {
      'linear-algebra': 'Linear algebra',
      calculus: 'Calculus',
      'differential-equations': 'Differential equations',
      analysis: 'Real analysis',
      'numerical-analysis': 'Numerical methods',
      'probability-statistics': 'Probability and statistics',
      'abstract-algebra': 'Abstract algebra',
      physics: 'Physics',
      electromagnetics: 'Electromagnetics',
    },
    inLanguage: (lang) => `In ${language('en', lang)}`,
    bookIn: (lang) => `The book is in ${language('en', lang)}.`,
    search: 'Search in the books',
    searchHint: 'Looks in headings and index words, not in all of the text. Use the language of the book.',
    results: 'Search results',
    found: (count, shown) => (count === 0 ? 'No heading or index word matches, but the word can still be in the text. Try a shorter or a related word, or open a section and use the search of your browser.' : count > shown ? `The first ${shown} of ${count} places. Add a word to find fewer.` : count === 1 ? '1 place found.' : `${count} places found.`),
    searchFailed: 'Not every book could be searched. Check your connection and reload the page.',
    term: 'Index',
    startReading: 'Start reading',
    contents: 'Contents',
    close: 'Close',
    skip: 'Skip to the text',
    smaller: 'A−, smaller text',
    larger: 'A+, larger text',
    textSize: (percent) => `Text size ${percent}%`,
    previous: 'Previous',
    next: 'Next',
    pager: 'Previous and next section',
    about: 'About this book',
    licence: 'Licence',
    fetched: (date) => `Copied from the author’s page on ${date}.`,
    changed: 'Changed by Formla:',
  },
  sv: {
    heading: 'Bibliotek',
    allBooks: 'Alla böcker',
    loading: 'Laddar…',
    loadFailed: 'Innehållet kunde inte laddas. Kontrollera anslutningen och ladda om sidan.',
    noBooks: 'Det finns inga böcker här än.',
    bookNotFound: 'Boken hittades inte.',
    sectionNotFound: 'Avsnittet hittades inte i boken.',
    subjects: {
      'linear-algebra': 'Linjär algebra',
      calculus: 'Analys',
      'differential-equations': 'Differentialekvationer',
      analysis: 'Reell analys',
      'numerical-analysis': 'Numeriska metoder',
      'probability-statistics': 'Sannolikhet och statistik',
      'abstract-algebra': 'Abstrakt algebra',
      physics: 'Fysik',
      electromagnetics: 'Elektromagnetism',
    },
    inLanguage: (lang) => `På ${language('sv', lang)}`,
    bookIn: (lang) => `Boken är på ${language('sv', lang)}.`,
    search: 'Sök i böckerna',
    searchHint: 'Söker i rubriker och registerord, inte i hela texten. Använd bokens språk.',
    results: 'Sökresultat',
    found: (count, shown) => (count === 0 ? 'Ingen rubrik och inget registerord stämmer, men ordet kan ändå finnas i texten. Prova ett kortare eller närliggande ord, eller öppna ett avsnitt och använd webbläsarens sökning.' : count > shown ? `De första ${shown} av ${count} ställen. Lägg till ett ord för att hitta färre.` : count === 1 ? '1 ställe hittades.' : `${count} ställen hittades.`),
    searchFailed: 'Alla böcker kunde inte sökas igenom. Kontrollera anslutningen och ladda om sidan.',
    term: 'Register',
    startReading: 'Börja läsa',
    contents: 'Innehåll',
    close: 'Stäng',
    skip: 'Hoppa till texten',
    smaller: 'A−, mindre text',
    larger: 'A+, större text',
    textSize: (percent) => `Textstorlek ${percent} %`,
    previous: 'Föregående',
    next: 'Nästa',
    pager: 'Föregående och nästa avsnitt',
    about: 'Om boken',
    licence: 'Licens',
    fetched: (date) => `Hämtad från författarens sida den ${date}.`,
    changed: 'Ändrat av Formla:',
  },
};

export const libraryMessages = (locale: Locale): LibraryMessages => MESSAGES[locale];
