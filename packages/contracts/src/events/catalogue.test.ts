import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import {
  DETAIL_TYPES,
  MAX_DETAIL_BYTES,
  SCHEMA_VERSION,
  eventCatalogue,
  eventFixtures,
  eventJsonSchemas,
  eventSourcesOf,
  isDetailType,
  parseEventDetail,
  parseEventDetailForConsumer,
  type DetailType,
} from './index.js';

/** Every detail-type in events.md §4, written out so a drift in either direction fails. */
const SPEC_DETAIL_TYPES = [
  'user.created',
  'user.updated',
  'user.consent.changed',
  'user.suspended',
  'user.reinstated',
  'user.deletion.requested',
  'user.deletion.cancelled',
  'user.deleted',
  'gdpr.erasure.completed',
  'user.erasure.finalized',
  'user.export.requested',
  'gdpr.export.part.ready',
  'user.export.ready',
  'user.inactivity.warned',
  'content.published',
  'content.unpublished',
  'lesson.completed',
  'exercise.attempted',
  'exam.started',
  'exam.submitted',
  'ai.grading.requested',
  'ai.grading.completed',
  'exam.graded',
  'tutor.question.answered',
  'tutor.feedback.given',
  'ai.quota.exceeded',
  'ai.spend.threshold.crossed',
  'ai.circuit.changed',
  'ai.cap.changed',
  'profile.mastery.updated',
  'recommendation.updated',
  'planner.item.completed',
  'planner.reminder.due',
  'study.streak.updated',
  'study.streak.at-risk',
  'achievement.unlocked',
  'city.level.changed',
  'subscription.changed',
  'payment.failed',
  'refund.issued',
  'config.deployed',
  'platform.deployment.completed',
] as const;

const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormats.default(ajv);

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function without(record: object, key: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));
}

describe('catalogue', () => {
  it('covers exactly the detail-types in events.md section 4', () => {
    expect([...DETAIL_TYPES].sort()).toEqual([...SPEC_DETAIL_TYPES].sort());
  });

  it('has a fixture for every detail-type and nothing else', () => {
    expect(Object.keys(eventFixtures).sort()).toEqual([...SPEC_DETAIL_TYPES].sort());
  });

  it('recognises detail-types', () => {
    expect(isDetailType('exam.graded')).toBe(true);
    expect(isDetailType('toString')).toBe(false);
    expect(isDetailType('user.registered')).toBe(false);
  });

  it('allows only the sources named in the catalogue', () => {
    expect(eventSourcesOf('exam.graded')).toEqual(['qmath.exams']);
    expect(eventSourcesOf('user.suspended')).toEqual(['qmath.profile']);
    expect(eventSourcesOf('ai.grading.completed')).toEqual(['qmath.tutor']);
    expect(eventSourcesOf('config.deployed')).toEqual(['qmath.admin']);
    expect(eventSourcesOf('platform.deployment.completed')).toEqual(['qmath.platform']);
    expect(eventSourcesOf('gdpr.erasure.completed')).toEqual(
      expect.arrayContaining(['qmath.exams', 'qmath.billing', 'qmath.analytics']),
    );
    expect(eventSourcesOf('gdpr.erasure.completed')).not.toContain('qmath.profile');
  });
});

describe.each(SPEC_DETAIL_TYPES)('%s', (detailType: DetailType) => {
  const fixture = eventFixtures[detailType];
  const schema = eventCatalogue[detailType].detail;

  it('accepts its fixture', () => {
    const result = schema.safeParse(fixture);
    expect(result.success ? [] : result.error.issues).toEqual([]);
  });

  it('round-trips through JSON unchanged', () => {
    const wire = JSON.stringify(parseEventDetail(detailType, fixture).data);
    const reparsed = parseEventDetail(detailType, JSON.parse(wire) as unknown);
    expect(reparsed.success).toBe(true);
    expect(reparsed.data).toEqual(fixture);
  });

  it('is accepted by the exported JSON Schema', () => {
    const validate = ajv.compile(eventJsonSchemas[detailType]);
    const ok = validate(clone(fixture));
    expect(validate.errors ?? []).toEqual([]);
    expect(ok).toBe(true);
  });

  it('rejects an unknown data field in both validators', () => {
    const bad = clone(fixture);
    (bad.data as Record<string, unknown>)['email'] = 'someone@example.com';
    expect(schema.safeParse(bad).success).toBe(false);
    expect(ajv.compile(eventJsonSchemas[detailType])(bad)).toBe(false);
  });

  it('rejects an unknown meta field and an unknown top-level field', () => {
    const badMeta = clone(fixture);
    (badMeta.meta as Record<string, unknown>)['userAgent'] = 'x';
    expect(schema.safeParse(badMeta).success).toBe(false);
    expect(schema.safeParse({ ...clone(fixture), extra: 1 }).success).toBe(false);
  });

  it('rejects a missing required data field', () => {
    const required = (eventJsonSchemas[detailType] as { properties: { data: { required: string[] } } }).properties.data
      .required;
    expect(required.length).toBeGreaterThan(0);
    for (const field of required) {
      const bad = { ...clone(fixture), data: without(fixture.data, field) };
      expect(schema.safeParse(bad).success, `missing ${field}`).toBe(false);
      expect(ajv.compile(eventJsonSchemas[detailType])(bad), `missing ${field}`).toBe(false);
    }
  });

  it('rejects schemaVersion 3 in the strict parser', () => {
    const bad = clone(fixture);
    (bad.meta as { schemaVersion: number }).schemaVersion = 3;
    expect(schema.safeParse(bad).success).toBe(false);
  });

  it('rejects a detail without meta', () => {
    expect(schema.safeParse({ data: clone(fixture).data }).success).toBe(false);
  });
});

describe.each(SPEC_DETAIL_TYPES)('%s consumer parser', (detailType: DetailType) => {
  const fixture = eventFixtures[detailType];

  it('accepts the fixture unchanged', () => {
    const result = parseEventDetailForConsumer(detailType, fixture);
    expect(result.success).toBe(true);
    expect(result.data).toEqual(fixture);
  });

  it('accepts a newer schemaVersion and strips unknown fields at every level', () => {
    const future = clone(fixture) as Record<string, unknown>;
    (future['meta'] as Record<string, unknown>)['schemaVersion'] = 3;
    (future['meta'] as Record<string, unknown>)['newMetaField'] = 'x';
    future['newTopLevel'] = 1;
    const addExtra = (key: string, node: unknown): void => {
      if (Array.isArray(node)) node.forEach((child) => addExtra(key, child));
      else if (node && typeof node === 'object') {
        for (const [name, child] of Object.entries(node)) addExtra(name, child);
        if (key !== 'deletedCounts') (node as Record<string, unknown>)['addedInV2'] = true;
      }
    };
    addExtra('data', future['data']);
    const expected = clone(fixture);
    (expected.meta as { schemaVersion: number }).schemaVersion = 3;

    expect(parseEventDetail(detailType, future).success).toBe(false);
    const result = parseEventDetailForConsumer(detailType, future);
    expect(result.success, JSON.stringify(result.error?.issues)).toBe(true);
    expect(result.data).toEqual(expected);
  });

  it('still enforces the 8 KB limit on the wire payload', () => {
    const big = clone(fixture) as Record<string, unknown>;
    big['padding'] = 'x'.repeat(MAX_DETAIL_BYTES);
    expect(parseEventDetailForConsumer(detailType, big).success).toBe(false);
  });

  it('still rejects a missing required data field', () => {
    const required = (eventJsonSchemas[detailType] as { properties: { data: { required: string[] } } }).properties.data
      .required;
    expect(required.length).toBeGreaterThan(0);
    for (const field of required) {
      const bad = { ...clone(fixture), data: without(fixture.data, field) };
      expect(parseEventDetailForConsumer(detailType, bad).success, `missing ${field}`).toBe(false);
    }
  });
});

describe('envelope', () => {
  const base = () => clone(eventFixtures['user.created']);

  it('requires the five mandatory meta fields', () => {
    for (const field of ['eventId', 'schemaVersion', 'occurredAt', 'correlationId', 'tenantId'] as const) {
      const bad = { ...base(), meta: without(base().meta, field) };
      expect(parseEventDetail('user.created', bad).success, field).toBe(false);
    }
  });

  it('accepts an older schemaVersion of the publisher shape, keeps it, and rejects 0 and one above the current', () => {
    const at = (schemaVersion: number) => ({ ...base(), meta: { ...base().meta, schemaVersion } });
    const old = parseEventDetail('user.created', at(SCHEMA_VERSION - 1));
    expect(old.success).toBe(true);
    expect(old.data?.meta.schemaVersion).toBe(SCHEMA_VERSION - 1);
    expect(parseEventDetail('user.created', at(SCHEMA_VERSION)).success).toBe(true);
    for (const bad of [0, -1, 1.5, SCHEMA_VERSION + 1]) expect(parseEventDetail('user.created', at(bad)).success, String(bad)).toBe(false);
    expect(parseEventDetail('user.created', { ...at(1), data: { ...base().data, extra: 1 } }).success).toBe(false);
  });

  it('treats causationId and producer as optional', () => {
    const minimal = { ...base(), meta: without(without(base().meta, 'causationId'), 'producer') };
    expect(parseEventDetail('user.created', minimal).success).toBe(true);
  });

  it.each([
    ['tenantId other than b2c', (d: ReturnType<typeof base>) => ((d.meta as { tenantId: string }).tenantId = 'acme')],
    ['unsupported schemaVersion', (d: ReturnType<typeof base>) => ((d.meta as { schemaVersion: number }).schemaVersion = SCHEMA_VERSION + 1)],
    ['non-ULID eventId', (d: ReturnType<typeof base>) => (d.meta.eventId = 'not-a-ulid')],
    ['non-UTC occurredAt', (d: ReturnType<typeof base>) => (d.meta.occurredAt = '2026-12-01T10:00:00+01:00')],
    ['non-ULID userId', (d: ReturnType<typeof base>) => (d.data.userId = 'auth-sub-1234')],
    ['unsupported locale', (d: ReturnType<typeof base>) => ((d.data as { locale: string }).locale = 'de')],
  ])('rejects %s', (_name, mutate) => {
    const bad = base();
    mutate(bad);
    expect(parseEventDetail('user.created', bad).success).toBe(false);
  });

  it('rejects a detail larger than 8 KB', () => {
    const big = clone(eventFixtures['ai.grading.requested']);
    big.data.items = big.data.items.flatMap((item) =>
      Array.from({ length: 60 }, () => ({ ...item, answerS3Key: `exam-artifacts/${'a'.repeat(400)}.json` })),
    );
    expect(JSON.stringify(big).length).toBeGreaterThan(MAX_DETAIL_BYTES);
    expect(parseEventDetail('ai.grading.requested', big).success).toBe(false);
  });

  it('keeps every fixture within the detail size limit', () => {
    for (const detailType of DETAIL_TYPES) {
      expect(JSON.stringify(eventFixtures[detailType]).length).toBeLessThanOrEqual(MAX_DETAIL_BYTES);
    }
  });
});

describe('field constraints', () => {
  it('caps planner.reminder.due title at 120 characters', () => {
    const ok = clone(eventFixtures['planner.reminder.due']);
    ok.data.title = 'x'.repeat(120);
    expect(parseEventDetail('planner.reminder.due', ok).success).toBe(true);
    ok.data.title = 'x'.repeat(121);
    expect(parseEventDetail('planner.reminder.due', ok).success).toBe(false);
  });

  it('rejects free text in opaque identifiers', () => {
    const bad = clone(eventFixtures['lesson.completed']);
    bad.data.lessonId = 'Intro to fractions';
    expect(parseEventDetail('lesson.completed', bad).success).toBe(false);
  });

  it('accepts only the listed spend thresholds', () => {
    const bad = clone(eventFixtures['ai.spend.threshold.crossed']);
    (bad.data as { thresholdPct: number }).thresholdPct = 80;
    expect(parseEventDetail('ai.spend.threshold.crossed', bad).success).toBe(false);
  });

  it('keeps contextPackKey optional on content.published', () => {
    const ok = clone(eventFixtures['content.published']);
    ok.data = without(ok.data, 'contextPackKey') as typeof ok.data;
    expect(parseEventDetail('content.published', ok).success).toBe(true);
  });

  it('keeps lessonVersion optional on tutor.question.answered', () => {
    const ok = clone(eventFixtures['tutor.question.answered']);
    ok.data = without(ok.data, 'lessonVersion') as typeof ok.data;
    expect(parseEventDetail('tutor.question.answered', ok).success).toBe(true);
  });

  it('allows a null nextAttemptAt on payment.failed', () => {
    const ok = clone(eventFixtures['payment.failed']);
    (ok.data as { nextAttemptAt: string | null }).nextAttemptAt = null;
    expect(parseEventDetail('payment.failed', ok).success).toBe(true);
  });

  it('limits GDPR participants to modules that hold user data', () => {
    const bad = clone(eventFixtures['gdpr.erasure.completed']);
    (bad.data as { module: string }).module = 'profile';
    expect(parseEventDetail('gdpr.erasure.completed', bad).success).toBe(false);
  });
});

describe('PII guard', () => {
  const BANNED = [
    'email',
    'name',
    'displayName',
    'firstName',
    'lastName',
    'phone',
    'address',
    'text',
    'body',
    'prompt',
    'answer',
    'comment',
    'ip',
    'title',
  ];
  const ALLOWED = new Map<string, string[]>([['title', ['planner.reminder.due']]]);

  function propertyNames(node: unknown, out: Set<string> = new Set()): Set<string> {
    if (Array.isArray(node)) {
      node.forEach((child) => propertyNames(child, out));
    } else if (node && typeof node === 'object') {
      for (const [key, value] of Object.entries(node)) {
        if (key === 'properties' && value && typeof value === 'object') {
          Object.keys(value).forEach((name) => out.add(name));
        }
        propertyNames(value, out);
      }
    }
    return out;
  }

  it.each(SPEC_DETAIL_TYPES)('%s has no banned property names', (detailType: DetailType) => {
    const names = propertyNames(eventJsonSchemas[detailType]);
    for (const banned of BANNED) {
      if (ALLOWED.get(banned)?.includes(detailType)) continue;
      expect(names.has(banned), `${detailType} exposes "${banned}"`).toBe(false);
    }
  });
});
