import { unstable_rethrow } from 'next/navigation';

/** View helpers for the billing views, shared by the server pages and the client forms. */

/** Minor units (öre) as SEK in the admin's language. */
export const sek = (minor: number, locale: string): string =>
  new Intl.NumberFormat(locale, { style: 'currency', currency: 'SEK' }).format(minor / 100);

/** Kronor as typed ("49", "49.5", "49,50") to öre, in integers; null unless above 0 with at most 2 decimals. */
export function toMinor(text: string): number | null {
  const m = /^(\d{1,7})(?:[.,](\d{1,2}))?$/.exec(text.trim());
  if (m === null) return null;
  const minor = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return minor >= 1 ? minor : null;
}

type Charge = { amount: number; amountRefunded: number; refunded: boolean };

/** What is left to refund of a charge, in öre. Stripe refuses more. */
export const leftOf = (c: Charge): number => (c.refunded ? 0 : Math.max(0, c.amount - c.amountRefunded));

/** "Fully refunded", "Refunded 9,00 kr of 99,00 kr", or undefined while nothing is refunded. */
export function refundedText(c: Charge, m: { locale: string; fullyRefunded: string; refundedOf: string }): string | undefined {
  if (leftOf(c) === 0) return m.fullyRefunded;
  if (c.amountRefunded === 0) return undefined;
  return m.refundedOf.replace('{refunded}', sek(c.amountRefunded, m.locale)).replace('{amount}', sek(c.amount, m.locale));
}

/**
 * Codes the refund and cancel routes return before any Stripe write (`withAdmin`'s token, role, step-up, admin lookup
 * and intent audit; the port's body, user, charge and subscription checks). Any other failure, `CONFLICT` and
 * `INTERNAL_ERROR` included, may follow a Stripe write.
 */
const NOTHING_DONE = new Set(['VALIDATION_FAILED', 'UNAUTHENTICATED', 'STEP_UP_REQUIRED', 'FORBIDDEN', 'NOT_FOUND', 'AUDIT_UNAVAILABLE', 'DEPENDENCY_UNAVAILABLE']);

/** A new Idempotency-Key is safe only when the last send did nothing at Stripe: a new key there is a new refund. */
export const mayStartNew = (s: { ok?: boolean; code?: string }): boolean => s.ok !== false || NOTHING_DONE.has(s.code ?? '');

type Form = { body?: unknown; ok?: boolean; code?: string };

/**
 * Wraps a form's Server Action on the client. A send that throws (the connection dropped) may have reached Stripe, so it
 * becomes a failed send that keeps key, body and ref, and offers only Retry. Thrown, it would reach the error boundary,
 * whose "Try again" remounts the form with a fresh key. Next's redirects and not-found pass through.
 */
export const keepOnThrow =
  <F extends Form>(act: (previous: F, f: FormData) => Promise<F>) =>
  async (previous: F, f: FormData): Promise<F> => {
    try {
      return await act(previous, f);
    } catch (error) {
      unstable_rethrow(error);
      const sent = f.get('intent') === 'send' && previous.body !== undefined;
      return { ...previous, ...(sent ? { ok: false } : {}), code: 'NETWORK_ERROR' };
    }
  };

/** A problem `code` as text; an unknown code (or `constructor`) is the generic failure. */
export const errorText = (m: { errors: Record<string, string>; failed: string }, code: string): string =>
  Object.hasOwn(m.errors, code) ? (m.errors[code] as string) : m.failed;
