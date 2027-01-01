import type { Locale } from '../../i18n/config';
import type { Book, Section } from './books';

export interface ExtrasProps {
  locale: Locale;
  book: Book;
  section: Section;
  /** Holds the finished text of the section. React never renders inside it, so its nodes stay the same while the page is open. */
  text: HTMLElement;
}

/** The place for the student's marks (LIB-05). */
export const SectionMarks = (_: ExtrasProps) => null;

/** The place for our interactive figures (LIB-08). */
export const SectionFigures = (_: ExtrasProps) => null;
