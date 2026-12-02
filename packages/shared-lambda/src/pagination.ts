import { problems } from './problem.js';

export const DEFAULT_LIMIT = 20;
export const MIN_LIMIT = 1;
export const MAX_LIMIT = 50;
const MAX_CURSOR_CHARS = 2048;

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export type CursorKey = Record<string, string | number>;

/**
 * Cursors are opaque, not signed. Only ever pass the decoded key as `ExclusiveStartKey` on a query whose key
 * condition pins the caller's own partition, so a forged cursor cannot reach another user's items.
 */
export function encodeCursor(key: CursorKey): string {
  return Buffer.from(JSON.stringify(key), 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string): CursorKey {
  const invalid = () => problems.validationFailed([{ path: 'cursor', message: 'Invalid cursor' }]);
  if (cursor.length === 0 || cursor.length > MAX_CURSOR_CHARS || !/^[A-Za-z0-9_-]+$/.test(cursor)) throw invalid();
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    throw invalid();
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw invalid();
  const entries = Object.entries(parsed);
  if (entries.length === 0 || !entries.every(([, v]) => typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v)))) {
    throw invalid();
  }
  return parsed as CursorKey;
}

export interface PageParams {
  cursor: CursorKey | undefined;
  limit: number;
}

/** Parses `?cursor=&limit=` (api.md §2.4). Throws VALIDATION_FAILED with `extra.errors[]`. */
export function parsePageParams(query: Record<string, string | undefined> | null | undefined): PageParams {
  const errors: { path: string; message: string }[] = [];
  let limit = DEFAULT_LIMIT;
  const rawLimit = query?.['limit'];
  if (rawLimit !== undefined) {
    if (!/^\d+$/.test(rawLimit) || Number(rawLimit) < MIN_LIMIT || Number(rawLimit) > MAX_LIMIT) {
      errors.push({ path: 'limit', message: `Must be an integer between ${MIN_LIMIT} and ${MAX_LIMIT}` });
    } else {
      limit = Number(rawLimit);
    }
  }
  let cursor: CursorKey | undefined;
  const rawCursor = query?.['cursor'];
  if (rawCursor !== undefined && rawCursor !== '') {
    try {
      cursor = decodeCursor(rawCursor);
    } catch {
      errors.push({ path: 'cursor', message: 'Invalid cursor' });
    }
  }
  if (errors.length > 0) throw problems.validationFailed(errors);
  return { cursor, limit };
}

/** Builds the `{items, nextCursor}` envelope from a query's items and its `LastEvaluatedKey`. */
export function buildPage<T>(items: T[], lastEvaluatedKey?: CursorKey | null): Page<T> {
  return { items, nextCursor: lastEvaluatedKey ? encodeCursor(lastEvaluatedKey) : null };
}
