'use server';

import type { AdminComponents } from '@qmath/contracts/api';
import { revalidatePath } from 'next/cache';
import { randomUUID } from 'node:crypto';
import { POST as refundRoute } from '../../app/api/admin/v1/users/[userId]/refunds/route';
import { POST as cancelRoute } from '../../app/api/admin/v1/users/[userId]/subscription/cancel/route';
import { callAdmin, requireSection } from '../ops/admin-call';
import { toMinor } from './format';

type S = AdminComponents['schemas'];
type Handler = (request: Request, args: { params: Promise<{ userId: string }> }) => Promise<Response>;

/**
 * One refund or cancel form. `review` fixes `body`; confirm and every retry then send exactly that body with `key`, so a
 * resubmit is the same request to the route and to Stripe and cannot refund twice. Only `intent=new` mints a new key.
 */
export interface BillingForm<B> {
  key: string;
  body?: B;
  /** Set once sent. */
  ok?: boolean;
  code?: string;
  /** The route's `x-correlation-id`, which the audit rows carry. */
  ref?: string;
}

const field = (f: FormData, name: string) => String(f.get(name) ?? '').trim();

/** The UI requires a reason for both operations, though the cancel route accepts none. */
function reasonOf(f: FormData): string | undefined {
  const reason = field(f, 'reason');
  return reason.length >= 1 && reason.length <= 500 ? reason : undefined;
}

function readRefund(f: FormData): S['RefundRequest'] | undefined {
  const chargeId = field(f, 'chargeId');
  const amount = field(f, 'amount');
  const minor = amount === '' ? undefined : toMinor(amount);
  const reason = reasonOf(f);
  if (chargeId === '' || chargeId.length > 64 || minor === null || reason === undefined) return undefined;
  return { chargeId, ...(minor === undefined ? {} : { amount: minor }), reason };
}

function readCancel(f: FormData): S['SubscriptionCancelRequest'] | undefined {
  const at = field(f, 'at');
  const reason = reasonOf(f);
  return (at === 'now' || at === 'period_end') && reason !== undefined ? { at, reason } : undefined;
}

/** `callAdmin` sends no extra headers, so the key goes on the request it builds. */
const withKey =
  (handler: Handler, key: string): Handler =>
  (request, args) => {
    request.headers.set('idempotency-key', key);
    return handler(request, args);
  };

async function step<B>(previous: BillingForm<B>, f: FormData, read: (f: FormData) => B | undefined, handler: Handler, path: string): Promise<BillingForm<B>> {
  await requireSection('billing');
  const intent = field(f, 'intent');
  if (intent === 'new') return { key: randomUUID() };
  if (intent !== 'send') {
    // A second click on Review must not turn into a send.
    if (previous.body !== undefined) return previous;
    const body = read(f);
    return body === undefined ? { key: previous.key, code: 'VALIDATION_FAILED' } : { key: previous.key, body };
  }
  if (previous.body === undefined) return previous;
  const userId = field(f, 'userId');
  const user = `/users/${encodeURIComponent(userId)}`;
  const r = await callAdmin(withKey(handler, previous.key), `${user}/${path}`, { method: 'POST', body: previous.body }, { params: Promise.resolve({ userId }) });
  // Not after a failure: the reload reads Stripe again, in the same function, right after it failed.
  if (r.ok) revalidatePath(`${user}/billing`);
  return {
    key: previous.key,
    body: previous.body,
    ok: r.ok,
    ...(r.ok ? {} : { code: r.code }),
    ...(r.correlationId === undefined ? {} : { ref: r.correlationId }),
  };
}

/** Server Actions can be called directly: the section is checked first, and the route checks role, step-up and body again. */
export async function refundAction(previous: BillingForm<S['RefundRequest']>, formData: FormData): Promise<BillingForm<S['RefundRequest']>> {
  return step(previous, formData, readRefund, refundRoute, 'refunds');
}

export async function cancelAction(
  previous: BillingForm<S['SubscriptionCancelRequest']>,
  formData: FormData,
): Promise<BillingForm<S['SubscriptionCancelRequest']>> {
  return step(previous, formData, readCancel, cancelRoute, 'subscription/cancel');
}
