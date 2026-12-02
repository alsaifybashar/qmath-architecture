import { describe, expect, it } from 'vitest';
import { PROBLEM_CODES, problemStatus, problems } from '../src/problem.js';
import type { ProblemCode , ProblemError} from '../src/problem.js';
import { problemResult } from '../src/http.js';

const BASE = 'https://qmath.test/problems';

// api.md §2.3
const EXPECTED: Record<ProblemCode, number> = {
  VALIDATION_FAILED: 400,
  UNAUTHENTICATED: 401,
  REAUTH_REQUIRED: 401,
  STEP_UP_REQUIRED: 401,
  FORBIDDEN: 403,
  ORIGIN_FORBIDDEN: 403,
  TIER_REQUIRED: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  EXAM_CLOSED: 409,
  IDEMPOTENCY_KEY_REUSED: 409,
  IN_EXAM: 423,
  QUOTA_EXCEEDED: 429,
  RATE_LIMITED: 429,
  MAINTENANCE: 503,
  TUTOR_UNAVAILABLE: 503,
  BILLING_UNAVAILABLE: 503,
  AUDIT_UNAVAILABLE: 503,
  DEPENDENCY_UNAVAILABLE: 503,
  TUTOR_BUSY: 503,
  INTERNAL_ERROR: 500,
};

const BUILDERS: Record<ProblemCode, () => ProblemError> = {
  VALIDATION_FAILED: () => problems.validationFailed([{ path: 'limit', message: 'bad' }]),
  UNAUTHENTICATED: () => problems.unauthenticated(),
  REAUTH_REQUIRED: () => problems.reauthRequired(),
  STEP_UP_REQUIRED: () => problems.stepUpRequired(),
  FORBIDDEN: () => problems.forbidden(),
  ORIGIN_FORBIDDEN: () => problems.originForbidden(),
  TIER_REQUIRED: () => problems.tierRequired(),
  NOT_FOUND: () => problems.notFound(),
  CONFLICT: () => problems.conflict(),
  EXAM_CLOSED: () => problems.examClosed(),
  IDEMPOTENCY_KEY_REUSED: () => problems.idempotencyKeyReused(),
  IN_EXAM: () => problems.inExam(),
  QUOTA_EXCEEDED: () => problems.quotaExceeded('daily'),
  RATE_LIMITED: () => problems.rateLimited(5),
  MAINTENANCE: () => problems.maintenance({ module: 'exams', until: null, retryAfterSec: 60 }),
  TUTOR_UNAVAILABLE: () => problems.tutorUnavailable(),
  BILLING_UNAVAILABLE: () => problems.billingUnavailable(),
  AUDIT_UNAVAILABLE: () => problems.auditUnavailable(),
  DEPENDENCY_UNAVAILABLE: () => problems.dependencyUnavailable(),
  TUTOR_BUSY: () => problems.tutorBusy(3),
  INTERNAL_ERROR: () => problems.internal(),
};

describe('RFC 9457 problems (api.md §2.3)', () => {
  it('covers exactly the codes in the table', () => {
    expect([...PROBLEM_CODES].sort()).toEqual(Object.keys(EXPECTED).sort());
  });

  describe.each(Object.entries(EXPECTED))('%s', (code, status) => {
    const build = BUILDERS[code as ProblemCode];

    it(`has status ${status}`, () => {
      expect(problemStatus(code as ProblemCode)).toBe(status);
      expect(build().status).toBe(status);
    });

    it('serialises to a complete problem body', () => {
      const body = build().toProblem('01JFCORRELATION000000000000', BASE);
      expect(body.code).toBe(code);
      expect(body.status).toBe(status);
      expect(body.type).toMatch(/^https:\/\/qmath\.test\/problems\/[a-z-]+$/);
      expect(body.title.length).toBeGreaterThan(0);
      expect(body.correlationId).toBe('01JFCORRELATION000000000000');
      expect(body.message.en.length).toBeGreaterThan(0);
      expect(body.message.sv.length).toBeGreaterThan(0);
      expect(body.message.sv).not.toBe(body.message.en);
    });

    it('becomes an application/problem+json response', () => {
      const result = problemResult(build(), 'cid-12345678');
      expect(result.statusCode).toBe(status);
      expect(result.headers?.['content-type']).toBe('application/problem+json');
    });
  });

  it('puts schema errors in extra.errors[] for VALIDATION_FAILED', () => {
    const body = problems.validationFailed([{ path: 'limit', message: 'bad' }]).toProblem('c', BASE);
    expect(body.extra).toEqual({ errors: [{ path: 'limit', message: 'bad' }] });
  });

  it('puts scope and resetsAt in extra for QUOTA_EXCEEDED', () => {
    const body = problems
      .quotaExceeded('monthly', { detail: 'Daily tutor quota reached', retryAfterSec: 3600, resetsAt: '2026-12-02T00:00:00+01:00' })
      .toProblem('c', BASE);
    expect(body.extra).toEqual({ scope: 'monthly', resetsAt: '2026-12-02T00:00:00+01:00' });
    expect(body.retryAfterSec).toBe(3600);
    expect(body.detail).toBe('Daily tutor quota reached');
    expect(body.type).toBe(`${BASE}/quota-exceeded`);
  });

  it('sends Retry-After for RATE_LIMITED, TUTOR_BUSY and MAINTENANCE', () => {
    expect(problemResult(problems.rateLimited(7), 'c').headers?.['retry-after']).toBe('7');
    expect(problemResult(problems.tutorBusy(3), 'c').headers?.['retry-after']).toBe('3');
    const maintenance = problems.maintenance({ module: 'exams', until: '2026-12-02T10:00:00Z', retryAfterSec: 120 });
    const result = problemResult(maintenance, 'c');
    expect(result.headers?.['retry-after']).toBe('120');
    expect(maintenance.toProblem('c', BASE).extra).toEqual({ module: 'exams', until: '2026-12-02T10:00:00Z' });
  });

  it('omits optional members that were not set and trims a trailing slash from the base URL', () => {
    const body = problems.notFound().toProblem('c', `${BASE}/`);
    expect(body).not.toHaveProperty('detail');
    expect(body).not.toHaveProperty('extra');
    expect(body).not.toHaveProperty('retryAfterSec');
    expect(body.type).toBe(`${BASE}/not-found`);
  });

  it('lets callers override the bilingual message', () => {
    const body = problems.forbidden({ message: { en: 'No', sv: 'Nej' } }).toProblem('c', BASE);
    expect(body.message).toEqual({ en: 'No', sv: 'Nej' });
  });
});
