import { problems } from '@qmath/server';

export interface LessonProgressUpdate {
  status: 'started' | 'completed';
  timeSpentSec: number;
  lastSection: string | undefined;
}

const MAX_SECTION_CHARS = 128;
const MAX_SECONDS = 2_147_483_647;

/** Strict `LessonProgressUpdate` (additionalProperties: false): every violation is listed in `extra.errors[]`. */
export function parseProgressUpdate(input: unknown): LessonProgressUpdate {
  const errors: { path: string; message: string }[] = [];
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw problems.validationFailed([{ path: '', message: 'Body must be a JSON object' }]);
  }
  const body = input as Record<string, unknown>;
  for (const name of Object.keys(body)) {
    if (!['status', 'timeSpentSec', 'lastSection'].includes(name)) errors.push({ path: name, message: 'Unknown field' });
  }
  const { status, timeSpentSec = 0, lastSection } = body;
  if (status !== 'started' && status !== 'completed') errors.push({ path: 'status', message: 'Must be "started" or "completed"' });
  if (typeof timeSpentSec !== 'number' || !Number.isInteger(timeSpentSec) || timeSpentSec < 0 || timeSpentSec > MAX_SECONDS) {
    errors.push({ path: 'timeSpentSec', message: 'Must be a non-negative integer' });
  }
  if (lastSection !== undefined && (typeof lastSection !== 'string' || lastSection.length > MAX_SECTION_CHARS)) {
    errors.push({ path: 'lastSection', message: `Must be a string of at most ${MAX_SECTION_CHARS} characters` });
  }
  if (errors.length > 0) throw problems.validationFailed(errors);
  return { status: status as LessonProgressUpdate['status'], timeSpentSec: timeSpentSec as number, lastSection: lastSection as string | undefined };
}

/** Path parameters are opaque IDs (shared.yaml `Id`); anything else cannot name a row. */
export function isId(value: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/.test(value);
}
