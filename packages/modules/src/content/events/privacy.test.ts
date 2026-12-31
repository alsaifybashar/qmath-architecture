import { describe, expect, it } from 'vitest';
import type { Sql } from '@qmath/events';
import { contentPrivacy } from './privacy.js';

const USER = '01JF8Z3K5M7Q9R2T4V6X8Y0A1B';

function recorder(respond: (text: string) => object[]) {
  const calls: { text: string; values: readonly unknown[] }[] = [];
  const tx: Sql = {
    query: async <R extends object>(text: string, values: readonly unknown[] = []) => {
      calls.push({ text, values });
      return { rows: respond(text) as R[] };
    },
  };
  return { tx, calls };
}

describe('contentPrivacy', () => {
  it('is the content participant', () => {
    expect(contentPrivacy.module).toBe('content');
  });

  it('exports the user progress, notes, marks and entitlement, selected by the given user only', async () => {
    const { tx, calls } = recorder((text) =>
      text.includes('content.progress') ? [{ lesson_id: 'les_1' }, { lesson_id: 'les_2' }]
      : text.includes('content.lesson_notes') ? [{ lesson_id: 'les_1', note: 'mine', bookmarked: true }]
      : text.includes('content.book_annotations') ? [{ id: 'mark_1', quote: 'q', comment: 'c' }]
      : text.includes('content.book_positions') ? [{ book_id: 'ula', section_id: 'sec-1' }]
      : [{ tier: 'premium', status: 'active' }],
    );
    expect(await contentPrivacy.export(tx, USER)).toEqual({
      module: 'content',
      progress: [{ lesson_id: 'les_1' }, { lesson_id: 'les_2' }],
      notes: [{ lesson_id: 'les_1', note: 'mine', bookmarked: true }],
      bookAnnotations: [{ id: 'mark_1', quote: 'q', comment: 'c' }],
      bookPositions: [{ book_id: 'ula', section_id: 'sec-1' }],
      entitlement: { tier: 'premium', status: 'active' },
    });
    for (const c of calls) {
      expect(c.values).toEqual([USER]);
      expect(c.text).toMatch(/where (n\.)?user_id = \$1/);
    }
  });

  it('exports a null entitlement for a user without one', async () => {
    const { tx } = recorder(() => []);
    expect(await contentPrivacy.export(tx, USER)).toEqual({ module: 'content', progress: [], notes: [], bookAnnotations: [], bookPositions: [], entitlement: null });
  });

  it('deletes progress, notes, marks, entitlement and stored idempotent responses and reports the counts', async () => {
    const counts: Record<string, number> = { 'content.progress': 5, 'content.lesson_notes': 3, 'content.book_annotations': 7, 'content.book_positions': 2, 'content.entitlements': 1, idempotency_keys: 0 };
    const { tx } = recorder((text) => [{ n: counts[Object.keys(counts).find((k) => text.includes(k)) ?? ''] ?? -1 }]);
    expect(await contentPrivacy.erase(tx, USER)).toEqual({ deletedCounts: { progress: 5, lesson_notes: 3, book_annotations: 7, book_positions: 2, entitlements: 1, idempotency_keys: 0 } });
  });
});
