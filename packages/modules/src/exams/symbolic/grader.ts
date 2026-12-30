import type { AnswerRule } from '../../content/exam-source/index.js';

export interface GradeRequest {
  answer: string;
  answerKey: string | number;
  tolerance: number | null;
  units: string | null;
  /** Both only when the question has them: a grader from before LRN-70 refuses unknown fields. */
  rule?: AnswerRule;
  typicalErrors?: string[];
}

export interface GradeVerdict {
  verdict: 'CORRECT' | 'INCORRECT' | 'UNDETERMINED';
  reason: string | null;
  /** The index of the typical error that a wrong answer equals. */
  matched?: number;
}

export interface SymbolicGrader {
  /** False while the breaker is open: the drainer then reads nothing, so an outage does not use up read counts. */
  available(): boolean;
  grade(request: GradeRequest, correlationId: string): Promise<GradeVerdict>;
}

export class GraderUnavailableError extends Error {
  constructor(reason: string) {
    super(`symbolic grader unavailable: ${reason}`);
    this.name = 'GraderUnavailableError';
  }
}

export interface GraderOptions {
  /** The `qmath-grader` origin; the function is `POST /api/grade` (services/grader/README.md). */
  url: string;
  secret: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  failureThreshold?: number;
  openMs?: number;
  now?: () => number;
}

const VERDICTS = new Set(['CORRECT', 'INCORRECT', 'UNDETERMINED']);

/**
 * The SymPy grader over HTTP (README §5.3): one attempt of 5 s (grader 4 s < client 5 s, ADR-0032); the queue retries.
 * A breaker stops calls after 5 consecutive failures for 30 s. A 503 means grading hit its time or memory limit and
 * counts as a failure, like a timeout.
 * shortcut: breaker state is per function instance, like the email sender's; share it in Postgres if instances multiply.
 */
export function httpSymbolicGrader(options: GraderOptions): SymbolicGrader {
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const threshold = options.failureThreshold ?? 5;
  const openMs = options.openMs ?? 30_000;
  const endpoint = `${options.url.replace(/\/+$/, '')}/api/grade`;
  let failures = 0;
  let openUntil = 0;

  function trip(reason: string): never {
    failures += 1;
    if (failures >= threshold) {
      failures = 0;
      openUntil = now() + openMs;
    }
    throw new GraderUnavailableError(reason);
  }

  return {
    available: () => now() >= openUntil,
    async grade(request, correlationId) {
      if (now() < openUntil) throw new GraderUnavailableError('breaker open');
      let response: Response;
      try {
        response = await doFetch(endpoint, {
          method: 'POST',
          headers: { authorization: `Bearer ${options.secret}`, 'content-type': 'application/json', 'x-correlation-id': correlationId },
          body: JSON.stringify(request),
          signal: AbortSignal.timeout(options.timeoutMs ?? 5000),
        });
      } catch (error) {
        return trip(error instanceof Error ? error.name : 'network');
      }
      if (response.status === 429 || response.status >= 500) return trip(`status ${response.status}`);
      // 400 and 401 are ours (a bad request, a wrong secret): the message retries and dead-letters, which alarms.
      if (!response.ok) throw new Error(`symbolic grader rejected the request: status ${response.status}`);
      const body = (await response.json()) as Partial<GradeVerdict>;
      if (typeof body.verdict !== 'string' || !VERDICTS.has(body.verdict)) throw new Error('symbolic grader returned no verdict');
      failures = 0;
      return { verdict: body.verdict, reason: typeof body.reason === 'string' ? body.reason : null, ...(typeof body.matched === 'number' ? { matched: body.matched } : {}) };
    },
  };
}
