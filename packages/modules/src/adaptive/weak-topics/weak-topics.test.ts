import { describe, expect, it } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import { createWeakTopics } from './index.js';

describe('createWeakTopics().weakTopicIds', () => {
  it('reads the weak topics of one user and course as adaptive, weakest first', async () => {
    const { db, calls } = fakeDb(() => [{ topic_id: 'T2' }, { topic_id: 'T1' }]);
    expect(await createWeakTopics(db).weakTopicIds('U1', 'C1')).toEqual(['T2', 'T1']);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ actor: { kind: 'system' }, values: ['U1', 'C1', 0.4] });
    expect(calls[0]?.text).toMatch(/from adaptive\.mastery[\s\S]*order by mastery/);
  });

  it('lets a database failure through', async () => {
    const { db } = fakeDb(() => new Error('down'));
    await expect(createWeakTopics(db).weakTopicIds('U1', 'C1')).rejects.toThrow('down');
  });
});
