import { describe, expect, it } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import { createRecipientLookup } from './index.js';

const U = '01JTESTRECP0000000000000A1';

describe('createRecipientLookup', () => {
  it('returns the address and locale, read as profile (system) through profile.recipient', async () => {
    const { db, calls } = fakeDb(() => [{ email: 'student@example.test', locale: 'en' }]);
    expect(await createRecipientLookup(db)(U)).toEqual({ email: 'student@example.test', locale: 'en' });
    expect(calls[0]).toMatchObject({ actor: { kind: 'system' }, values: [U] });
    expect(calls[0]?.text).toMatch(/from profile\.recipient\(\$1\)/);
  });

  it('returns null when the student is erased, unknown or has no verified address, so the job is dropped', async () => {
    const { db } = fakeDb(() => []);
    expect(await createRecipientLookup(db)(U)).toBeNull();
  });

  it('throws on a database failure, so the email job is retried', async () => {
    const { db } = fakeDb(() => new Error('db down'));
    await expect(createRecipientLookup(db)(U)).rejects.toThrow('db down');
  });
});
