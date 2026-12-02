export type Locale = 'en' | 'sv';

export interface BilingualMessage {
  en: string;
  sv: string;
}

export type QuotaScope = 'daily' | 'monthly' | 'deep' | 'grading' | 'global';

export interface ValidationIssue {
  path: string;
  message: string;
}

/** Wire shape of an `application/problem+json` body (api.md §2.3). */
export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  code: ProblemCode;
  detail?: string;
  correlationId: string;
  retryAfterSec?: number;
  message: BilingualMessage;
  extra?: Record<string, unknown>;
}

interface ProblemSpec {
  status: number;
  slug: string;
  title: string;
  message: BilingualMessage;
}

const SPECS = {
  VALIDATION_FAILED: {
    status: 400,
    slug: 'validation-failed',
    title: 'Validation failed',
    message: { en: 'The request is invalid.', sv: 'Begäran är ogiltig.' },
  },
  UNAUTHENTICATED: {
    status: 401,
    slug: 'unauthenticated',
    title: 'Authentication required',
    message: { en: 'You need to sign in.', sv: 'Du behöver logga in.' },
  },
  REAUTH_REQUIRED: {
    status: 401,
    slug: 'reauth-required',
    title: 'Recent sign-in required',
    message: { en: 'Please sign in again to continue.', sv: 'Logga in igen för att fortsätta.' },
  },
  STEP_UP_REQUIRED: {
    status: 401,
    slug: 'step-up-required',
    title: 'Step-up authentication required',
    message: { en: 'Please confirm your identity again.', sv: 'Bekräfta din identitet igen.' },
  },
  FORBIDDEN: {
    status: 403,
    slug: 'forbidden',
    title: 'Forbidden',
    message: { en: 'You are not allowed to do this.', sv: 'Du har inte behörighet att göra detta.' },
  },
  ORIGIN_FORBIDDEN: {
    status: 403,
    slug: 'origin-forbidden',
    title: 'Origin not allowed',
    message: { en: 'This origin is not allowed.', sv: 'Den här ursprungsadressen är inte tillåten.' },
  },
  TIER_REQUIRED: {
    status: 403,
    slug: 'tier-required',
    title: 'Premium subscription required',
    message: { en: 'This feature requires a premium plan.', sv: 'Den här funktionen kräver en premiumplan.' },
  },
  NOT_FOUND: {
    status: 404,
    slug: 'not-found',
    title: 'Not found',
    message: { en: 'The resource was not found.', sv: 'Resursen hittades inte.' },
  },
  CONFLICT: {
    status: 409,
    slug: 'conflict',
    title: 'Conflict',
    message: { en: 'The request conflicts with the current state.', sv: 'Begäran står i konflikt med nuvarande tillstånd.' },
  },
  EXAM_CLOSED: {
    status: 409,
    slug: 'exam-closed',
    title: 'Exam closed',
    message: { en: 'This exam is closed.', sv: 'Det här provet är stängt.' },
  },
  IDEMPOTENCY_KEY_REUSED: {
    status: 409,
    slug: 'idempotency-key-reused',
    title: 'Idempotency key reused',
    message: {
      en: 'This Idempotency-Key was already used with a different request.',
      sv: 'Den här Idempotency-Key har redan använts med en annan begäran.',
    },
  },
  IN_EXAM: {
    status: 423,
    slug: 'in-exam',
    title: 'Locked during exam',
    message: { en: 'The tutor is locked during an active exam.', sv: 'Handledaren är låst under ett pågående prov.' },
  },
  QUOTA_EXCEEDED: {
    status: 429,
    slug: 'quota-exceeded',
    title: 'Quota exceeded',
    message: { en: 'Your quota has been reached.', sv: 'Din kvot är nådd.' },
  },
  RATE_LIMITED: {
    status: 429,
    slug: 'rate-limited',
    title: 'Too many requests',
    message: { en: 'Too many requests. Try again shortly.', sv: 'För många förfrågningar. Försök igen strax.' },
  },
  MAINTENANCE: {
    status: 503,
    slug: 'maintenance',
    title: 'Under maintenance',
    message: {
      en: 'This service is under maintenance. Please try again later.',
      sv: 'Tjänsten är under underhåll. Försök igen senare.',
    },
  },
  TUTOR_UNAVAILABLE: {
    status: 503,
    slug: 'tutor-unavailable',
    title: 'Tutor unavailable',
    message: { en: 'The tutor is temporarily unavailable.', sv: 'Handledaren är tillfälligt otillgänglig.' },
  },
  BILLING_UNAVAILABLE: {
    status: 503,
    slug: 'billing-unavailable',
    title: 'Billing unavailable',
    message: { en: 'Billing is temporarily unavailable.', sv: 'Fakturering är tillfälligt otillgänglig.' },
  },
  AUDIT_UNAVAILABLE: {
    status: 503,
    slug: 'audit-unavailable',
    title: 'Audit unavailable',
    message: { en: 'Auditing is temporarily unavailable.', sv: 'Granskning är tillfälligt otillgänglig.' },
  },
  DEPENDENCY_UNAVAILABLE: {
    status: 503,
    slug: 'dependency-unavailable',
    title: 'Dependency unavailable',
    message: { en: 'A required service is unavailable.', sv: 'En nödvändig tjänst är otillgänglig.' },
  },
  TUTOR_BUSY: {
    status: 503,
    slug: 'tutor-busy',
    title: 'Tutor busy',
    message: { en: 'The tutor is busy. Try again in a few seconds.', sv: 'Handledaren är upptagen. Försök igen om några sekunder.' },
  },
  INTERNAL_ERROR: {
    status: 500,
    slug: 'internal-error',
    title: 'Internal error',
    message: { en: 'Something went wrong.', sv: 'Något gick fel.' },
  },
} as const satisfies Record<string, ProblemSpec>;

export type ProblemCode = keyof typeof SPECS;

export const PROBLEM_CODES = Object.keys(SPECS) as ProblemCode[];

export function problemStatus(code: ProblemCode): number {
  return SPECS[code].status;
}

export interface ProblemOptions {
  detail?: string;
  message?: BilingualMessage;
  retryAfterSec?: number;
  extra?: Record<string, unknown>;
  cause?: unknown;
}

/** Thrown by handlers (and the toolkit) to produce an RFC 9457 response. */
export class ProblemError extends Error {
  readonly code: ProblemCode;
  readonly status: number;
  readonly detail: string | undefined;
  readonly bilingual: BilingualMessage;
  readonly retryAfterSec: number | undefined;
  readonly extra: Record<string, unknown> | undefined;

  constructor(code: ProblemCode, options: ProblemOptions = {}) {
    super(options.detail ?? SPECS[code].title, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'ProblemError';
    this.code = code;
    this.status = SPECS[code].status;
    this.detail = options.detail;
    this.bilingual = options.message ?? SPECS[code].message;
    this.retryAfterSec = options.retryAfterSec;
    this.extra = options.extra;
  }

  toProblem(correlationId: string, baseUrl: string): ProblemDetails {
    const spec = SPECS[this.code];
    const body: ProblemDetails = {
      type: `${baseUrl.replace(/\/+$/, '')}/${spec.slug}`,
      title: spec.title,
      status: spec.status,
      code: this.code,
      correlationId,
      message: this.bilingual,
    };
    if (this.detail !== undefined) body.detail = this.detail;
    if (this.retryAfterSec !== undefined) body.retryAfterSec = this.retryAfterSec;
    if (this.extra !== undefined) body.extra = this.extra;
    return body;
  }
}

type Simple = (options?: ProblemOptions) => ProblemError;

function simple(code: ProblemCode): Simple {
  return (options) => new ProblemError(code, options);
}

/** One constructor per api.md §2.3 code. Throw the result: `throw problems.notFound()`. */
export const problems = {
  validationFailed: (errors: ValidationIssue[], options: ProblemOptions = {}) =>
    new ProblemError('VALIDATION_FAILED', { ...options, extra: { ...options.extra, errors } }),
  unauthenticated: simple('UNAUTHENTICATED'),
  reauthRequired: simple('REAUTH_REQUIRED'),
  stepUpRequired: simple('STEP_UP_REQUIRED'),
  forbidden: simple('FORBIDDEN'),
  originForbidden: simple('ORIGIN_FORBIDDEN'),
  tierRequired: simple('TIER_REQUIRED'),
  notFound: simple('NOT_FOUND'),
  conflict: simple('CONFLICT'),
  examClosed: simple('EXAM_CLOSED'),
  idempotencyKeyReused: simple('IDEMPOTENCY_KEY_REUSED'),
  inExam: simple('IN_EXAM'),
  quotaExceeded: (scope: QuotaScope, options: ProblemOptions & { resetsAt?: string } = {}) => {
    const { resetsAt, ...rest } = options;
    return new ProblemError('QUOTA_EXCEEDED', {
      ...rest,
      extra: { ...rest.extra, scope, ...(resetsAt === undefined ? {} : { resetsAt }) },
    });
  },
  rateLimited: (retryAfterSec: number, options: ProblemOptions = {}) =>
    new ProblemError('RATE_LIMITED', { ...options, retryAfterSec }),
  maintenance: (
    info: { module: string; until?: string | null; retryAfterSec?: number },
    options: ProblemOptions = {},
  ) =>
    new ProblemError('MAINTENANCE', {
      ...options,
      ...(info.retryAfterSec === undefined ? {} : { retryAfterSec: info.retryAfterSec }),
      extra: { ...options.extra, module: info.module, until: info.until ?? null },
    }),
  tutorUnavailable: simple('TUTOR_UNAVAILABLE'),
  billingUnavailable: simple('BILLING_UNAVAILABLE'),
  auditUnavailable: simple('AUDIT_UNAVAILABLE'),
  dependencyUnavailable: simple('DEPENDENCY_UNAVAILABLE'),
  tutorBusy: (retryAfterSec: number, options: ProblemOptions = {}) =>
    new ProblemError('TUTOR_BUSY', { ...options, retryAfterSec }),
  internal: simple('INTERNAL_ERROR'),
};
