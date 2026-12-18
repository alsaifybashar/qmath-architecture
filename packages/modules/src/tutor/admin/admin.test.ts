import type { AdminIdentity } from '@qmath/authz';
import { ProblemError } from '@qmath/server';
import { describe, expect, it } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { parse } from 'yaml';
import { createTutorAdmin } from './index.js';

const SUPER: AdminIdentity = { adminId: '01JTESTADM1N0000000000000A', groups: ['admin-super'] };
const ctx = { correlationId: '01JTESTC0RRE1AT10N00000000' };
const current = {
  version: 3, global_cap_micros: '100000000', free_pool_micros: '40000000', paid_pool_micros: '60000000',
  quotas: { paid: { deepMonthly: 80 } }, soft_caps: { free: 250_000 },
};
const body = { globalCap: 120, pools: { free: 40, paid: 80 }, tierQuotas: { 'paid.deepMonthly': 60 }, perUserSoftCap: 1.5, perUserSoftCaps: { free: 0.3, paid: 1.5 } };

const dir = fileURLToPath(new URL('../../../../contracts/openapi/', import.meta.url));
const ajv = new Ajv2020.default({ strict: false, allErrors: true });
(addFormats as unknown as { default: (a: unknown) => void }).default(ajv);
for (const f of ['shared.yaml', 'admin.yaml']) ajv.addSchema({ ...(parse(readFileSync(dir + f, 'utf8')) as object), $id: `https://qmath.test/openapi/${f}` });
const aiLimitsErrors = (value: unknown) => {
  const validate = ajv.getSchema('https://qmath.test/openapi/admin.yaml#/components/schemas/AiLimits');
  if (!validate) throw new Error('no AiLimits schema');
  return validate(value) ? [] : validate.errors;
};

function setup(opts: { empty?: boolean; race?: boolean } = {}) {
  const { db, calls } = fakeDb((text) => {
    if (text.startsWith('select version')) return opts.empty ? [] : [current];
    if (text.startsWith('insert into tutor.ai_limits')) {
      if (opts.race) return Object.assign(new Error('duplicate key'), { code: '23505' });
      return [{ version: 4, global_cap_micros: '120000000', free_pool_micros: '40000000', paid_pool_micros: '80000000', quotas: { free: {}, paid: { deepMonthly: 60 } }, soft_caps: { free: 300_000, paid: 1_500_000 } }];
    }
    if (text.startsWith('insert into tutor.spend_pools')) return [{ month: '2026-12' }];
    if (text.includes('sum(spent_micros)')) return [{ spent: '12345678', cap: '120000000' }];
    return [];
  });
  return { port: createTutorAdmin({ db }), calls };
}

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ProblemError) return e.code;
    throw e;
  }
  throw new Error('expected a problem');
}

describe('tutor admin port', () => {
  it('refuses a student identity and other admin groups before touching the database', async () => {
    const { port, calls } = setup();
    const student = { adminId: '01JTESTSTVDENTA00000000000', groups: [] } as AdminIdentity;
    const claimsOnly = { qmathUserId: '01JTESTSTVDENTA00000000000' } as unknown as AdminIdentity;
    const support: AdminIdentity = { adminId: SUPER.adminId, groups: ['admin-support', 'admin-finance'] };
    for (const who of [student, claimsOnly, support]) {
      expect(await code(port.getSpendCap(who))).toBe('FORBIDDEN');
      expect(await code(port.putSpendCap(who, body, ctx))).toBe('FORBIDDEN');
    }
    expect(calls).toEqual([]);
  });

  it('shows the newest limits in USD with every tier quota, matching the contract', async () => {
    const limits = await setup().port.getSpendCap(SUPER);
    expect(aiLimitsErrors(limits)).toEqual([]);
    expect(limits).toMatchObject({
      globalCap: 100,
      pools: { free: 40, paid: 60 },
      perUserSoftCap: 1.5,
      perUserSoftCaps: { free: 0.25, paid: 1.5 },
    });
    expect(limits.tierQuotas).toMatchObject({ 'free.daily': 10, 'paid.deepMonthly': 80, 'paid.grading': 200 });
  });

  it('reports no cap at all before the first version (fail closed)', async () => {
    expect(await setup({ empty: true }).port.getSpendCap(SUPER)).toMatchObject({ globalCap: 0, pools: { free: 0, paid: 0 } });
  });

  it('writes a new version, this month\'s pool caps and ai.cap.changed in one transaction', async () => {
    const { port, calls } = setup();
    const limits = await port.putSpendCap(SUPER, body, ctx);
    expect(limits).toMatchObject({ globalCap: 120, pools: { free: 40, paid: 80 } });
    const insert = calls.find((c) => c.text.startsWith('insert into tutor.ai_limits'));
    expect(insert?.values).toEqual([4, 120_000_000, 40_000_000, 80_000_000, '{"free":{},"paid":{"deepMonthly":60}}', '{"free":300000,"paid":1500000}', SUPER.adminId]);
    expect(calls.find((c) => c.text.startsWith('insert into tutor.spend_pools'))?.values).toEqual([40_000_000, 80_000_000, 4]);
    const event = JSON.parse(String(calls.find((c) => c.text.includes('outbox'))?.values.find((v) => String(v).includes('detail-type')))) as Record<string, unknown>;
    expect(event['detail-type']).toBe('ai.cap.changed');
    expect(calls.some((c) => c.text === 'select tutor.redrive_pending_ai()')).toBe(true);
    expect(event['data']).toEqual({ month: '2026-12', oldCapUsd: 100, newCapUsd: 120, pools: { free: 40, paid: 80 }, actorAdminId: SUPER.adminId });
    expect(calls.every((c) => c.actor.kind === 'system')).toBe(true);
  });

  it('keeps the free soft cap when only the deprecated paid soft cap is sent', async () => {
    const { port, calls } = setup();
    const { perUserSoftCaps: _, ...legacy } = body;
    await port.putSpendCap(SUPER, { ...legacy, perUserSoftCap: 2 }, ctx);
    expect(calls.find((c) => c.text.startsWith('insert into tutor.ai_limits'))?.values[5]).toBe('{"free":250000,"paid":2000000}');
  });

  it('rejects a cap that is not the sum of the pools, unknown quota keys and extra fields', async () => {
    const { port, calls } = setup();
    for (const bad of [
      { ...body, globalCap: 121 },
      { ...body, tierQuotas: { 'gold.daily': 1 } },
      { ...body, pools: { free: 40, paid: 80, extra: 1 } },
      { ...body, globalCap: -1 },
    ]) expect(await code(port.putSpendCap(SUPER, bad, ctx))).toBe('VALIDATION_FAILED');
    expect(calls).toEqual([]);
  });

  it('answers 409 when another override took the version first', async () => {
    expect(await code(setup({ race: true }).port.putSpendCap(SUPER, body, ctx))).toBe('CONFLICT');
  });

  it('reports month-to-date spend for the admin cost view', async () => {
    const { port, calls } = setup();
    expect(await port.monthToDate(new Date('2026-12-13T10:00:00Z'))).toEqual({ spent: 12.345678, cap: 120 });
    expect(calls[0]?.values).toEqual(['2026-12-13T10:00:00.000Z']);
  });
});
