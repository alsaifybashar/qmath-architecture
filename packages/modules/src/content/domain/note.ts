import { problems } from '@qmath/server';

/** The same limit as the check in `content.lesson_notes`, in characters (code points). */
export const MAX_NOTE_CHARS = 4000;

function strictObject(input: unknown, fields: readonly string[]): { body: Record<string, unknown>; errors: { path: string; message: string }[] } {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw problems.validationFailed([{ path: '', message: 'Body must be a JSON object' }]);
  }
  const body = input as Record<string, unknown>;
  return { body, errors: Object.keys(body).filter((name) => !fields.includes(name)).map((path) => ({ path, message: 'Unknown field' })) };
}

/** Strict `LessonNoteUpdate`. The messages never repeat the text. A text of only white space is no note; Postgres cannot store NUL. */
export function parseNoteUpdate(input: unknown): { text: string; version: string | null } {
  const { body, errors } = strictObject(input, ['text', 'version']);
  const { text, version } = body;
  if (typeof text !== 'string' || [...text].length > MAX_NOTE_CHARS) {
    errors.push({ path: 'text', message: `Must be a string of at most ${MAX_NOTE_CHARS} characters` });
  }
  if (version !== null && typeof version !== 'string') errors.push({ path: 'version', message: 'Must be the version of the note that was read, or null' });
  if (errors.length > 0) throw problems.validationFailed(errors);
  const clean = (text as string).replaceAll('\0', '');
  return { text: clean.trim() === '' ? '' : clean, version: version as string | null };
}

/** Strict `LessonBookmarkUpdate`. */
export function parseBookmarkUpdate(input: unknown): boolean {
  const { body, errors } = strictObject(input, ['bookmarked']);
  if (typeof body['bookmarked'] !== 'boolean') errors.push({ path: 'bookmarked', message: 'Must be true or false' });
  if (errors.length > 0) throw problems.validationFailed(errors);
  return body['bookmarked'] as boolean;
}
