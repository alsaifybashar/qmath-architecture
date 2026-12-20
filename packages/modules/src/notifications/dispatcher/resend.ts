export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
  headers: Record<string, string>;
  idempotencyKey: string;
}

export type SendEmail = (email: OutgoingEmail) => Promise<void>;

export class EmailUnavailableError extends Error {
  constructor(reason: string) {
    super(`email provider unavailable: ${reason}`);
    this.name = 'EmailUnavailableError';
  }
}

export interface ResendOptions {
  apiKey: string;
  /** `Qmath <no-reply@mail.qmath.<tld>>` on the domain verified in Resend's EU region. */
  from: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** Consecutive failures that open the breaker, and how long it stays open. */
  failureThreshold?: number;
  openMs?: number;
  now?: () => number;
}

/**
 * Resend's send API (README §5.8): one attempt of 3 s per call; the queue retries. A breaker stops calls after 5
 * consecutive failures for 30 s, so an outage costs one timeout per message only until it opens.
 * shortcut: breaker state is per function instance, like the tutor's; share it in Postgres if instances multiply.
 */
export function resendSender(options: ResendOptions): SendEmail {
  const doFetch = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const threshold = options.failureThreshold ?? 5;
  const openMs = options.openMs ?? 30_000;
  let failures = 0;
  let openUntil = 0;

  return async (email) => {
    // A missing setting is not an outage: no request leaves and the breaker stays shut; the job retries, then dead-letters.
    if (!options.apiKey.trim() || !options.from.trim()) throw new EmailUnavailableError('not configured');
    if (now() < openUntil) throw new EmailUnavailableError('breaker open');
    let response: Response;
    try {
      response = await doFetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${options.apiKey}`,
          'content-type': 'application/json',
          'idempotency-key': email.idempotencyKey,
        },
        body: JSON.stringify({ from: options.from, to: [email.to], subject: email.subject, text: email.text, html: email.html, headers: email.headers }),
        signal: AbortSignal.timeout(options.timeoutMs ?? 3000),
      });
    } catch (error) {
      trip();
      throw new EmailUnavailableError(error instanceof Error ? error.name : 'network');
    }
    // 429 and 5xx are the provider's trouble; other 4xx are ours and do not open the breaker.
    if (response.status === 429 || response.status >= 500) {
      trip();
      throw new EmailUnavailableError(`status ${response.status}`);
    }
    // 409: the same key is in flight or was already sent with another body (a locale change); either way it went out.
    if (!response.ok && response.status !== 409) throw new Error(`email provider rejected the message: status ${response.status}`);
    failures = 0;
  };

  function trip() {
    failures += 1;
    if (failures >= threshold) {
      failures = 0;
      openUntil = now() + openMs;
    }
  }
}
