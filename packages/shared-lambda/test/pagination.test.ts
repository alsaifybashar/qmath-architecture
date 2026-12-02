import { describe, expect, it } from 'vitest';
import { DEFAULT_LIMIT, MAX_LIMIT, buildPage, decodeCursor, encodeCursor, parsePageParams } from '../src/pagination.js';
import { ProblemError } from '../src/problem.js';

function problemOf(fn: () => unknown): ProblemError {
  try {
    fn();
  } catch (error) {
    if (error instanceof ProblemError) return error;
    throw error;
  }
  throw new Error('expected a ProblemError');
}

describe('cursor pagination (api.md §2.4)', () => {
  it('round-trips a DynamoDB key through an opaque cursor', () => {
    const key = { PK: 'USER#01JF', SK: 'ATTEMPT#01JG', n: 7 };
    const cursor = encodeCursor(key);
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(cursor).not.toContain('USER');
    expect(decodeCursor(cursor)).toEqual(key);
  });

  it('round-trips through buildPage and parsePageParams', () => {
    const page = buildPage([{ id: 1 }, { id: 2 }], { PK: 'A', SK: 'B' });
    expect(page.items).toHaveLength(2);
    expect(page.nextCursor).not.toBeNull();
    const params = parsePageParams({ cursor: page.nextCursor ?? undefined, limit: '2' });
    expect(params).toEqual({ cursor: { PK: 'A', SK: 'B' }, limit: 2 });
  });

  it('returns a null nextCursor on the last page', () => {
    expect(buildPage(['a'])).toEqual({ items: ['a'], nextCursor: null });
    expect(buildPage(['a'], null).nextCursor).toBeNull();
  });

  it('defaults the limit to 20 and accepts 1..50', () => {
    expect(parsePageParams(undefined)).toEqual({ cursor: undefined, limit: DEFAULT_LIMIT });
    expect(parsePageParams({}).limit).toBe(20);
    expect(parsePageParams({ limit: '1' }).limit).toBe(1);
    expect(parsePageParams({ limit: String(MAX_LIMIT) }).limit).toBe(50);
    expect(parsePageParams({ cursor: '' }).cursor).toBeUndefined();
  });

  it.each(['0', '51', '-1', '1.5', 'abc', '', '1e1'])('rejects limit=%s with VALIDATION_FAILED', (limit) => {
    const error = problemOf(() => parsePageParams({ limit }));
    expect(error.code).toBe('VALIDATION_FAILED');
    expect(error.extra?.['errors']).toEqual([expect.objectContaining({ path: 'limit' })]);
  });

  it.each([
    ['not base64 json', 'bm90LWpzb24'],
    ['bad characters', 'abc$%^'],
    ['json array', Buffer.from('[1]').toString('base64url')],
    ['json null', Buffer.from('null').toString('base64url')],
    ['empty object', Buffer.from('{}').toString('base64url')],
    ['nested value', Buffer.from('{"PK":{"S":"x"}}').toString('base64url')],
    ['oversized', 'A'.repeat(5000)],
  ])('rejects a cursor that is %s', (_name, cursor) => {
    const error = problemOf(() => parsePageParams({ cursor }));
    expect(error.code).toBe('VALIDATION_FAILED');
    expect(error.extra?.['errors']).toEqual([expect.objectContaining({ path: 'cursor' })]);
    expect(problemOf(() => decodeCursor(cursor)).code).toBe('VALIDATION_FAILED');
  });

  it('reports every invalid parameter at once', () => {
    const error = problemOf(() => parsePageParams({ limit: '99', cursor: '%%%' }));
    expect(error.extra?.['errors']).toHaveLength(2);
  });
});
