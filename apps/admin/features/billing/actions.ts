'use server';

import { createSessionClient } from '@qmath/authz';
import type { AdminComponents } from '@qmath/contracts/api';
import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { randomUUID } from 'node:crypto';
import { POST as refundRoute } from '../../app/api/admin/v1/users/[userId]/refunds/route';
import { POST as cancelRoute } from '../../app/api/admin/v1/users/[userId]/subscription/cancel/route';
import { callAdmin, requireSection } from '../ops/admin-call';
import { mayStartNew, toMinor } from './format';

type S = AdminComponents['schemas'];
type Handler = (request: Request, args: { params: Promise<{ userId: string }> }) => Promise<Response>;

const TOTP_CODE = /^\d{6}$/;

/**
 * One refund or cancel form. `review` fixes `body`; confirm and every retry then send exactly that body with `key`. The
 * route replays a finished request for 30 days and Stripe answers a repeated key with its first result for 24 h, so a
 * retry does not refund twice. `intent=new` mints a new key only when `mayStartNew` shows nothing was done at Stripe.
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

/** Every reviewed refund names its amount. */
export type RefundBody = Required<S['RefundRequest']>;

/**
 * The form posts what is left of each charge (`left.<chargeId>`, öre): an empty amount means exactly that, and more, or a
 * charge without it, is refused. Only a check for the admin: the route and Stripe decide.
 */
function readRefund(f: FormData): RefundBody | undefined {
  const chargeId = field(f, 'chargeId');
  const amount = field(f, 'amount');
  const posted = field(f, `left.${chargeId}`);
  const left = /^\d{1,9}$/.test(posted) ? Number(posted) : undefined;
  const reason = reasonOf(f);
  if (left === undefined || chargeId.length > 64 || reason === undefined) return undefined;
  const minor = amount === '' ? left : toMinor(amount);
  return minor === null || minor === 0 || minor > left ? undefined : { chargeId, amount: minor, reason };
}

function readCancel(f: FormData): S['SubscriptionCancelRequest'] | undefined {
  const at = field(f, 'at');
  const reason = reasonOf(f);
  return (at === 'now' || at === 'period_end') && reason !== undefined ? { at, reason } : undefined;
}

/**
 * Step-up, as in the GDPR and CMS consoles: verifies a current code for the session's own TOTP factor and stores the
 * re-stamped token in the cookies, so the route's 10-minute step-up check passes.
 */
async function stepUp(code: string): Promise<boolean> {
  if (!TOTP_CODE.test(code)) return false;
  const { auth } = createSessionClient(await cookies());
  const { data, error } = await auth.mfa.listFactors();
  const factorId = error === null ? data.totp[0]?.id : undefined;
  if (factorId === undefined) return false;
  return (await auth.mfa.challengeAndVerify({ factorId, code })).error === null;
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
  if (intent === 'new') return mayStartNew(previous) ? { key: randomUUID() } : previous;
  if (intent !== 'send') {
    // A second click on Review must not turn into a send.
    if (previous.body !== undefined) return previous;
    const body = read(f);
    return body === undefined ? { key: previous.key, code: 'VALIDATION_FAILED' } : { key: previous.key, body };
  }
  if (previous.body === undefined) return previous;
  if (!(await stepUp(field(f, 'code').replace(/\s/g, '')))) return { ...previous, code: 'CODE_REJECTED' };
  const userId = field(f, 'userId');
  const user = `/users/${encodeURIComponent(userId)}`;
  const r = await callAdmin(withKey(handler, previous.key), `${user}/${path}`, { method: 'POST', body: previous.body }, { params: Promise.resolve({ userId }) });
  // Step-up's cookie write already re-renders the page after every send (one more billing read, inside maxDuration);
  // a success asks for it explicitly, so the new charge state does not rest on that.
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
export async function refundAction(previous: BillingForm<RefundBody>, formData: FormData): Promise<BillingForm<RefundBody>> {
  return step(previous, formData, readRefund, refundRoute, 'refunds');
}

export async function cancelAction(
  previous: BillingForm<S['SubscriptionCancelRequest']>,
  formData: FormData,
): Promise<BillingForm<S['SubscriptionCancelRequest']>> {
  return step(previous, formData, readCancel, cancelRoute, 'subscription/cancel');
}
