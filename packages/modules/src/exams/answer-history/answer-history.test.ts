import { describe, expect, it } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import { createAnswerHistory } from './index.js';

describe('createAnswerHistory().answers', () => {
  it('reads the answers of one user as exams, with the time as RFC 3339', async () => {
    const row = { exerciseId: 'X1', topicIds: ['T1'], status: 'GRADED', correct: true, durationSec: 12, hintsUsed: 1, attemptNo: 2 };
    const { db, calls } = fakeDb(() => [{ ...row, answeredAt: new Date('2026-12-14T09:30:00Z') }]);
    expect(await createAnswerHistory(db).answers('U1')).toEqual([{ ...row, answeredAt: '2026-12-14T09:30:00.000Z' }]);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ actor: { kind: 'system' }, values: ['U1', 1000] });
  });

  it('lets a database failure through', async () => {
    const { db } = fakeDb(() => new Error('down'));
    await expect(createAnswerHistory(db).answers('U1')).rejects.toThrow('down');
  });
});
