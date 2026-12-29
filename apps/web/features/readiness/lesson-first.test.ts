import { describe, expect, it, vi } from 'vitest';
import { loadLearner } from './api';

describe('loadLearner', () => {
  it('counts a topic whose lesson comes first as weak, and asks content once about its exercise', async () => {
    const recommendations = async () => ({
      ok: true as const,
      body: { items: [{ recommendationId: 'E5', type: 'exercise', id: 'E5', topicId: 'T5', reasonCode: 'LESSON_FIRST', reason: { en: '', sv: '' } }] },
    });
    const mastery = async () => ({ ok: true as const, body: { items: [{ topicId: 'T5', mastery: 0.2 }] } });
    const read = vi.fn(async () => ({ ok: true as const, status: 200, body: { items: [{ exerciseId: 'E5' }] as never } }));
    expect(await loadLearner({ mastery, recommendations }, read)).toEqual({ mastery: new Map([['T5', 0.2]]), open: ['T5'] });
    expect(read).toHaveBeenCalledTimes(1);
  });
});
