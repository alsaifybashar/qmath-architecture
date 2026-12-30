'use client';

import type { AdminComponents } from '@qmath/contracts/api';
import { useActionState, useEffect, type ReactNode } from 'react';
import { cancelAction, refundAction, type BillingForm, type RefundBody } from './actions';
import { errorText, keepOnThrow, leftOf, mayStartNew, sek } from './format';
import type { BillingViewMessages } from './billing-view-messages';
import type { BillingMessages } from './messages';

type S = AdminComponents['schemas'];

const refund = keepOnThrow(refundAction);
const cancel = keepOnThrow(cancelAction);

/**
 * Fields until reviewed; then the fixed request with a step-up code and Confirm (Retry once sent), the outcome and the
 * audit reference. A new request is offered only when the last send did nothing at Stripe.
 */
function Steps<B>(p: { state: BillingForm<B>; pending: boolean; m: BillingMessages; fields: ReactNode; summary: ReactNode; confirm: string; done: string; danger?: boolean }) {
  const { state, pending, m } = p;
  const sent = state.ok !== undefined;
  const fresh = mayStartNew(state);
  const guard = pending || !fresh;
  // A reload would drop this form's key while the outcome is unknown, and the next try would be a new request.
  useEffect(() => {
    if (!guard) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [guard]);
  return (
    <>
      {state.body === undefined ? (
        p.fields
      ) : (
        <>
          <dl className="qp-dl qp-wide">{p.summary}</dl>
          {state.ok !== true && (
            <>
              <label className="qp-wide">
                {m.code}
                <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required />
              </label>
              <button type="submit" name="intent" value="send" className={p.danger === true ? 'qp-danger-btn' : 'qa-primary'} disabled={pending}>
                {sent ? m.retry : p.confirm}
              </button>
            </>
          )}
          {fresh && (
            <button type="submit" name="intent" value="new" formNoValidate disabled={pending}>
              {sent ? m.startNew : m.change}
            </button>
          )}
        </>
      )}
      <div aria-live="polite" className="qp-wide">
        {state.ok === true && (
          <p role="status" className="qo-ok">
            ✓ {p.done}
          </p>
        )}
        {state.code !== undefined && (
          <p role="alert" className="qo-error">
            ✕ {errorText(m, state.code)}
          </p>
        )}
        {!fresh && <p className="qa-muted">{m.retryNote}</p>}
        {state.ref !== undefined && (
          <p>
            {m.auditRef} <code>{state.ref}</code>
          </p>
        )}
      </div>
    </>
  );
}

export function RefundForm({ userId, charges, initialKey, m, v }: { userId: string; charges: S['Charge'][]; initialKey: string; m: BillingMessages; v: BillingViewMessages }) {
  const [state, action, pending] = useActionState<BillingForm<RefundBody>, FormData>(refund, { key: initialKey });
  const open = charges.filter((c) => leftOf(c) > 0);
  const b = state.body;
  const charge = charges.find((c) => c.chargeId === b?.chargeId);
  return (
    <form action={action} className="qp-form">
      <input type="hidden" name="userId" value={userId} />
      <Steps
        state={state}
        pending={pending}
        m={m}
        confirm={m.confirmRefund}
        done={m.refundDone}
        fields={
          open.length === 0 ? (
            <p>{m.nothingToRefund}</p>
          ) : (
            <>
              <p className="qa-muted qp-wide">{v.refundWhy}</p>
              <label>
                {m.chargeId}
                <select name="chargeId" required>
                  {open.map((c) => (
                    <option key={c.chargeId} value={c.chargeId}>
                      {`${c.createdAt.slice(0, 10)} · ${m.leftToRefund.replace('{left}', sek(leftOf(c), m.locale))} · ${c.chargeId}`}
                    </option>
                  ))}
                </select>
              </label>
              {open.map((c) => (
                <input key={c.chargeId} type="hidden" name={`left.${c.chargeId}`} value={leftOf(c)} />
              ))}
              <label>
                {m.amount}
                <input name="amount" inputMode="decimal" pattern="\d{1,7}([.,]\d{1,2})?" autoComplete="off" />
              </label>
              <label className="qp-wide">
                {m.reason}
                <input name="reason" required maxLength={500} />
              </label>
              <button type="submit" name="intent" value="review" className="qa-primary" disabled={pending}>
                {m.review}
              </button>
            </>
          )
        }
        summary={
          b !== undefined && (
            <>
              <dt>{m.chargeId}</dt>
              <dd>
                <code>{b.chargeId}</code>
                {charge !== undefined && ` (${m.charged} ${sek(charge.amount, m.locale)})`}
              </dd>
              {charge !== undefined && (
                <>
                  <dt>{m.refundedSoFar}</dt>
                  <dd>{sek(charge.amountRefunded, m.locale)}</dd>
                </>
              )}
              <dt>{m.refundAmount}</dt>
              <dd>{sek(b.amount, m.locale)}</dd>
              <dt>{m.reasonShort}</dt>
              <dd>{b.reason}</dd>
            </>
          )
        }
      />
    </form>
  );
}

export function CancelForm({ userId, live, initialKey, m, v }: { userId: string; live: boolean; initialKey: string; m: BillingMessages; v: BillingViewMessages }) {
  const [state, action, pending] = useActionState<BillingForm<S['SubscriptionCancelRequest']>, FormData>(cancel, { key: initialKey });
  const b = state.body;
  return (
    <form action={action} className="qp-form">
      <input type="hidden" name="userId" value={userId} />
      <Steps
        state={state}
        pending={pending}
        m={m}
        confirm={m.confirmCancel}
        done={m.cancelDone}
        danger
        fields={
          !live ? (
            <p>{m.noLive}</p>
          ) : (
            <>
              <p className="qa-muted qp-wide">{v.cancelWhy}</p>
              <fieldset className="qp-wide">
                <legend>{m.when}</legend>
                <label>
                  <input type="radio" name="at" value="period_end" defaultChecked /> {m.at.period_end}
                </label>
                <label>
                  <input type="radio" name="at" value="now" /> {m.at.now}
                </label>
              </fieldset>
              <label className="qp-wide">
                {m.reason}
                <input name="reason" required maxLength={500} />
              </label>
              <button type="submit" name="intent" value="review" className="qp-danger-btn" disabled={pending}>
                {m.review}
              </button>
            </>
          )
        }
        summary={
          b !== undefined && (
            <>
              <dt>{m.when}</dt>
              <dd>{m.at[b.at]}</dd>
              <dt>{m.reasonShort}</dt>
              <dd>{b.reason}</dd>
            </>
          )
        }
      />
    </form>
  );
}
