import { problems } from '@qmath/server';
import { parseVersionedText, storable, strictObject } from './note.js';

/** The same limits as the checks in `content.book_annotations`. */
export const MAX_QUOTE_CHARS = 500;
const MAX_OFFSET = 1_000_000;
/** Of one student in one book, bookmarks included. */
export const MAX_MARKS_PER_BOOK = 2000;
/** Over all books. The server does not know the books, so without these two a student could fill the database with made-up IDs. */
export const MAX_MARKS = 20_000;
export const MAX_POSITIONS = 200;

export const MARK_KINDS = ['highlight', 'bookmark'] as const;
const COLOURS = ['important', 'unsure', 'learned'] as const;
export type Colour = (typeof COLOURS)[number];

/** What a mark is made with. Only the colour of it can change later. */
export interface NewMark {
  kind: (typeof MARK_KINDS)[number];
  book_id: string;
  edition: string;
  section_id: string;
  start_block: string | null;
  start_offset: number | null;
  end_block: string | null;
  end_offset: number | null;
  quote: string | null;
  colour: Colour | null;
}

export type MarkUpdate =
  | { type: 'create'; mark: NewMark }
  | { type: 'colour'; colour: Colour }
  | { type: 'comment'; text: string; version: string | null };

const PLACE = ['kind', 'bookId', 'edition', 'sectionId'] as const;
const PASSAGE = ['startBlock', 'startOffset', 'endBlock', 'endOffset', 'quote', 'colour'] as const;

/** An ID of a book, section or block (docs/plans/library/format.md). The server does not know the books. */
export function isBookId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_.-]{0,127}$/.test(value);
}

/** Made by the page, so its form is checked like the database does. */
export const isMarkId = (value: string): boolean => /^[0-9A-HJKMNP-TV-Z]{26}$/.test(value);

const isOffset = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= MAX_OFFSET;
const isColour = (value: unknown): value is Colour => COLOURS.includes(value as Colour);

/** Strict `AnnotationUpdate`: one of its three shapes. The messages never repeat a value: the quote and the comment are private. */
export function parseMarkUpdate(input: unknown): MarkUpdate {
  const fields = typeof input === 'object' && input !== null ? input : {};
  if ('kind' in fields) return { type: 'create', mark: parseNewMark(input) };
  if ('comment' in fields) return { type: 'comment', ...parseVersionedText(input, 'comment') };
  const { body, errors } = strictObject(input, ['colour']);
  if (!isColour(body['colour'])) errors.push({ path: 'colour', message: `Must be one of ${COLOURS.join(', ')}` });
  if (errors.length > 0) throw problems.validationFailed(errors);
  return { type: 'colour', colour: body['colour'] as Colour };
}

function parseNewMark(input: unknown): NewMark {
  const highlight = (input as { kind: unknown }).kind === 'highlight';
  const { body, errors } = strictObject(input, highlight ? [...PLACE, ...PASSAGE] : PLACE);
  const check = (valid: boolean, path: string, message: string) => void (valid || errors.push({ path, message }));
  check(MARK_KINDS.includes(body['kind'] as NewMark['kind']), 'kind', `Must be one of ${MARK_KINDS.join(', ')}`);
  for (const path of ['bookId', 'sectionId', ...(highlight ? ['startBlock', 'endBlock'] : [])]) check(isBookId(body[path]), path, 'Must be an ID of the book');
  const { edition, startOffset, endOffset } = body;
  check(typeof edition === 'string' && /^[a-z0-9.-]{1,64}$/.test(edition), 'edition', 'Must be 1 to 64 of a-z, 0-9, . and -');
  const quote = typeof body['quote'] === 'string' ? storable(body['quote']) : '';
  if (highlight) {
    for (const path of ['startOffset', 'endOffset']) check(isOffset(body[path]), path, `Must be an integer from 0 to ${MAX_OFFSET}`);
    if (body['startBlock'] === body['endBlock'] && isOffset(startOffset) && isOffset(endOffset)) {
      check(startOffset < endOffset, 'endOffset', 'Must be after startOffset in the same block');
    }
    check(quote !== '' && [...quote].length <= MAX_QUOTE_CHARS, 'quote', `Must be a string of 1 to ${MAX_QUOTE_CHARS} characters`);
    check(isColour(body['colour']), 'colour', `Must be one of ${COLOURS.join(', ')}`);
  }
  if (errors.length > 0) throw problems.validationFailed(errors);
  const own = <T>(value: unknown) => (highlight ? (value as T) : null);
  return {
    kind: body['kind'] as NewMark['kind'],
    book_id: body['bookId'] as string,
    edition: edition as string,
    section_id: body['sectionId'] as string,
    start_block: own(body['startBlock']),
    start_offset: own(startOffset),
    end_block: own(body['endBlock']),
    end_offset: own(endOffset),
    quote: own(quote),
    colour: own(body['colour']),
  };
}

/** Strict `ReadingPositionUpdate`. */
export function parsePositionUpdate(input: unknown): string {
  const { body, errors } = strictObject(input, ['sectionId']);
  if (!isBookId(body['sectionId'])) errors.push({ path: 'sectionId', message: 'Must be an ID of the book' });
  if (errors.length > 0) throw problems.validationFailed(errors);
  return body['sectionId'] as string;
}
