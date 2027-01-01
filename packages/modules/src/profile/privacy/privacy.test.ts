import type { Sql } from '@qmath/events';
import { describe, expect, it } from 'vitest';
import { profilePrivacy } from './index.js';

const USER = '01JTESTVSER000000000000001';
const REQ = '01JTESTREQ0000000000000001';

function recorder(respond: (text: string) => object[] = () => []) {
  const calls: { text: string; values: readonly unknown[] }[] = [];
  const tx: Sql = {
    query: async <R extends object>(text: string, values: readonly unknown[] = []) => {
      calls.push({ text, values });
      return { rows: respond(text) as R[] };
    },
  };
  return { tx, calls };
}

describe('profilePrivacy.export', () => {
  it('returns every profile row class for the user, reading only that user', async () => {
    const { tx, calls } = recorder((text) => {
      if (text.includes('profile.identity_map')) return [{ user_id: USER }];
      if (text.includes('profile.users')) return [{ user_id: USER, display_name: 'Synthetic' }];
      if (text.includes('profile.consent_log')) return [{ consent_id: 'c1' }, { consent_id: 'c2' }];
      if (text.includes('profile.dsr')) return [{ request_id: REQ, kind: 'export' }];
      if (text.includes('profile.idempotency_keys')) return [{ scoped_key: `${USER}#k` }];
      return [];
    });
    expect(await profilePrivacy.export(tx, USER)).toEqual({
      module: 'profile',
      identity: { user_id: USER },
      user: { user_id: USER, display_name: 'Synthetic' },
      consentLog: [{ consent_id: 'c1' }, { consent_id: 'c2' }],
      requests: [{ request_id: REQ, kind: 'export' }],
      idempotencyKeys: [{ scoped_key: `${USER}#k` }],
    });
    expect(calls).toHaveLength(5);
    for (const column of ['first_name', 'last_name', 'date_of_birth', 'university', 'study_year', 'program']) expect(calls[1]?.text).toContain(column);
    for (const c of calls) {
      expect(c.values).toEqual([USER]);
      expect(c.text).toMatch(/where user_id = \$1/);
      expect(c.text).not.toMatch(/\bselect \*/);
    }
  });

  it('returns empty classes for a user with no profile rows', async () => {
    const { tx } = recorder();
    expect(await profilePrivacy.export(tx, USER)).toEqual({
      module: 'profile',
      identity: null,
      user: null,
      consentLog: [],
      requests: [],
      idempotencyKeys: [],
    });
  });
});

describe('profilePrivacy.erase', () => {
  it('deletes the rows through erase_user_rows for the erasure in progress, then the user outbox rows', async () => {
    const { tx, calls } = recorder((text) => {
      if (text.includes('from profile.dsr')) return [{ request_id: REQ }];
      if (text.includes('erase_user_rows')) return [{ counts: { users: 1, consentLog: 2, dsr: 1, idempotencyKeys: 0 } }];
      if (text.includes('erase_outbox')) return [{ n: 3 }];
      return [];
    });
    expect(await profilePrivacy.erase(tx, USER)).toEqual({
      deletedCounts: { users: 1, consentLog: 2, dsr: 1, idempotencyKeys: 0, outbox: 3 },
    });
    expect(calls.find((c) => c.text.includes('erase_user_rows'))?.values).toEqual([REQ]);
    expect(calls.find((c) => c.text.includes('erase_outbox'))?.values).toEqual([USER]);
    expect(calls.some((c) => /delete\s+from/i.test(c.text))).toBe(false);
  });

  it('is idempotent once the erasure is finalised: nothing left, nothing deleted', async () => {
    const { tx, calls } = recorder((text) => (text.includes('as n') ? [{ n: 0 }] : []));
    expect(await profilePrivacy.erase(tx, USER)).toEqual({ deletedCounts: {} });
    expect(calls.some((c) => c.text.includes('erase_user_rows') || c.text.includes('erase_outbox'))).toBe(false);
  });

  it('refuses to erase a live account that has no erasure in progress', async () => {
    const { tx, calls } = recorder((text) => (text.includes('as n') ? [{ n: 2 }] : []));
    await expect(profilePrivacy.erase(tx, USER)).rejects.toThrow('no erasure in progress');
    expect(calls.some((c) => c.text.includes('erase_user_rows') || c.text.includes('erase_outbox'))).toBe(false);
  });

  it('propagates the database refusal when participants have not all acknowledged', async () => {
    const tx: Sql = {
      query: async <R extends object>(text: string) => {
        if (text.includes('erase_user_rows')) throw Object.assign(new Error('erasure is not ready'), { code: '42501' });
        return { rows: (text.includes('from profile.dsr') ? [{ request_id: REQ }] : []) as R[] };
      },
    };
    await expect(profilePrivacy.erase(tx, USER)).rejects.toThrow('not ready');
  });
});
