import { ProblemError } from '@qmath/server';
import { describe, expect, it } from 'vitest';
import type { ModuleDb } from '../../db.js';
import { createAuditExportCron } from './cron.js';

function setup(secret: string | undefined) {
  const calls: string[] = [];
  const db: ModuleDb = {
    run: async (_actor, fn) =>
      fn({
        query: async <R extends object>(text: string) => {
          calls.push(text);
          return { rows: (text.includes('mark_audit_exported') ? [] : [{ seq: '1', line: '{}' }]) as unknown as R[] };
        },
      }),
    end: async () => undefined,
  };
  const puts: string[] = [];
  const cron = createAuditExportCron({ db, store: { put: async (key) => void puts.push(key) }, secret: () => secret, now: () => 0 });
  return { cron, calls, puts };
}

const call = (authorization?: string) =>
  new Request('https://admin.example/api/internal/jobs/audit-export', authorization === undefined ? {} : { headers: { authorization } });

describe('createAuditExportCron', () => {
  it('runs the export with the cron secret and reports the counts', async () => {
    const { cron, puts } = setup('s3cret-value');
    await expect(cron(call('Bearer s3cret-value'))).resolves.toMatchObject({ status: 200, body: { copied: 1, more: false } });
    expect(puts).toHaveLength(1);
  });

  it.each([
    ['no header', 's3cret-value', undefined],
    ['a wrong secret', 's3cret-value', 'Bearer nope'],
    ['an unset secret', undefined, 'Bearer '],
    ['an empty secret', '', 'Bearer x'],
  ])('refuses %s with 401 and touches nothing', async (_name, secret, authorization) => {
    const { cron, calls } = setup(secret);
    const error = await cron(call(authorization)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProblemError);
    expect((error as ProblemError).status).toBe(401);
    expect(calls).toEqual([]);
  });
});
