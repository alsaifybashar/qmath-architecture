import { eventFixtures } from '@qmath/contracts/events';
import { describe, expect, it } from 'vitest';
import { EventContractError, assertPublishable, buildEnvelope, writeOutbox } from '../src/outbox.js';
import { FakeDb } from './fake-db.js';

const fixture = eventFixtures['exam.graded'].data;
const graded = () => structuredClone(fixture);
const ctx = { correlationId: '01JF8Y3K5M7Q9R2T4V6X8Y0A1B', occurredAt: new Date('2026-12-01T10:00:00.123Z') };

describe('buildEnvelope', () => {
  it('builds a publishable envelope with a fresh ULID, second-precision time and the module as producer', () => {
    const env = buildEnvelope('exams', 'exam.graded', graded(), ctx);
    expect(env.source).toBe('qmath.exams');
    expect(env.meta.eventId).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    expect(env.meta.occurredAt).toBe('2026-12-01T10:00:00Z');
    expect(env.meta).toMatchObject({ schemaVersion: 1, tenantId: 'b2c', producer: 'exams' });
    expect(env.meta).not.toHaveProperty('causationId');
    expect(assertPublishable('exams', env)).toEqual(env);
  });
});

describe('assertPublishable', () => {
  const env = () => buildEnvelope('exams', 'exam.graded', graded(), ctx);

  it('rejects a source other than the writing module', () => {
    expect(() => assertPublishable('exams', { ...env(), source: 'qmath.billing' })).toThrow(/source must be qmath.exams/);
  });

  it('rejects a detail-type the module does not publish', () => {
    const forged = { ...buildEnvelope('exams', 'exam.graded', graded(), ctx), source: 'qmath.tutor' };
    expect(() => assertPublishable('tutor', forged)).toThrow(/tutor does not publish exam.graded/);
  });

  it('rejects unknown detail-types and extra or missing envelope keys', () => {
    expect(() => assertPublishable('exams', { ...env(), 'detail-type': 'exam.exploded' })).toThrow(/unknown detail-type/);
    expect(() => assertPublishable('exams', { ...env(), extra: 1 })).toThrow(/exactly/);
    const { data: _data, ...missing } = env();
    expect(() => assertPublishable('exams', missing)).toThrow(/exactly/);
    expect(() => assertPublishable('exams', null)).toThrow(EventContractError);
  });

  it('reports schema issues by path without echoing values', () => {
    const bad = env();
    (bad.data as Record<string, unknown>)['email'] = 'student@example.com';
    (bad.data as Record<string, unknown>)['userId'] = 'not-a-ulid';
    try {
      assertPublishable('exams', bad);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(EventContractError);
      const issues = (err as EventContractError).issues.join('\n');
      expect(issues).toMatch(/userId/);
      expect(issues).not.toMatch(/student@example\.com|not-a-ulid/);
    }
  });
});

describe('writeOutbox', () => {
  it('inserts the validated envelope into the module outbox on the given transaction', async () => {
    const db = new FakeDb();
    const env = buildEnvelope('exams', 'exam.graded', graded(), ctx);
    const id = await db.transaction((tx) => writeOutbox(tx, 'exams', env));
    expect(id).toBe(env.meta.eventId);
    const insert = db.queries.at(-1);
    expect(insert?.text).toMatch(/^insert into "exams"\.outbox \(event_id, source, detail_type, envelope\)/);
    expect(insert?.values.slice(0, 3)).toEqual([env.meta.eventId, 'qmath.exams', 'exam.graded']);
    expect(JSON.parse(String(insert?.values[3]))).toEqual(env);
  });

  it('writes nothing when validation fails', async () => {
    const db = new FakeDb();
    const env = { ...buildEnvelope('exams', 'exam.graded', graded(), ctx), source: 'qmath.tutor' as const };
    await expect(db.transaction((tx) => writeOutbox(tx, 'exams', env))).rejects.toThrow(EventContractError);
    expect(db.queries).toHaveLength(0);
  });

  it('refuses a schema name that is not a module', async () => {
    const db = new FakeDb();
    const env = buildEnvelope('exams', 'exam.graded', graded(), ctx);
    await expect(db.transaction((tx) => writeOutbox(tx, 'exams"; drop table x; --' as 'exams', env))).rejects.toThrow();
    expect(db.queries).toHaveLength(0);
  });
});
