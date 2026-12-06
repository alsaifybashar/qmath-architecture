import { problems } from './problem.js';

export const DEFAULT_LIMIT = 20;
export const MIN_LIMIT = 1;
export const MAX_LIMIT = 50;
const MAX_CURSOR_CHARS = 2048;

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/** The keyset of the last row on a page, for example `{ createdAt, id }`. */
export type CursorKey = Record<string, string | number>;

/**
 * Cursors are opaque, not signed. Only use the decoded key as a keyset bound (`WHERE (created_at, id) < ($1, $2)`)
 * on a query that is already restricted to the caller by RLS or an explicit owner filter, so a forged cursor cannot
 * reach another user's rows.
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
export function parsePageParams(query: URLSearchParams | Record<string, string | undefined> | null | undefined): PageParams {
  const get = (name: string): string | undefined =>
    query instanceof URLSearchParams ? (query.get(name) ?? undefined) : query?.[name];
  const errors: { path: string; message: string }[] = [];
  let limit = DEFAULT_LIMIT;
  const rawLimit = get('limit');
  if (rawLimit !== undefined) {
    if (!/^\d+$/.test(rawLimit) || Number(rawLimit) < MIN_LIMIT || Number(rawLimit) > MAX_LIMIT) {
      errors.push({ path: 'limit', message: `Must be an integer between ${MIN_LIMIT} and ${MAX_LIMIT}` });
    } else {
      limit = Number(rawLimit);
    }
  }
  let cursor: CursorKey | undefined;
  const rawCursor = get('cursor');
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

/**
 * Builds the `{items, nextCursor}` envelope. Fetch `limit + 1` rows: when more than `limit` come back, the page is
 * trimmed and the cursor is the keyset of its last item.
 */
export function buildPage<T>(rows: T[], limit: number, keyOf: (item: T) => CursorKey): Page<T> {
  if (rows.length <= limit) return { items: rows, nextCursor: null };
  const items = rows.slice(0, limit);
  const last = items[items.length - 1];
  return { items, nextCursor: last === undefined ? null : encodeCursor(keyOf(last)) };
}
