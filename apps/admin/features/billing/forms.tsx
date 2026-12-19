'use client';

import type { AdminComponents } from '@qmath/contracts/api';
import { useActionState, type ReactNode } from 'react';
import { cancelAction, refundAction, type BillingForm } from './actions';
import { errorText, sek } from './format';
import type { BillingMessages } from './messages';

type S = AdminComponents['schemas'];

/** Fields until reviewed; then the fixed request with Confirm (Retry once sent), the outcome and the audit reference. */
function Steps<B>(p: { state: BillingForm<B>; pending: boolean; m: BillingMessages; fields: ReactNode; summary: ReactNode; confirm: string; done: string }) {
  const { state, pending, m } = p;
  const sent = state.ok !== undefined;
  return (
    <>
      {state.body === undefined ? (
        p.fields
      ) : (
        <>
          <dl>{p.summary}</dl>
          {state.ok !== true && (
            <button type="submit" name="intent" value="send" disabled={pending}>
              {sent ? m.retry : p.confirm}
            </button>
          )}
          <button type="submit" name="intent" value="new" disabled={pending}>
            {sent ? m.startNew : m.change}
          </button>
        </>
      )}
      <div aria-live="polite">
        {state.ok === true && <p className="qo-ok">{p.done}</p>}
        {state.code !== undefined && <p className="qo-error">{errorText(m, state.code)}</p>}
        {state.ok === false && <p className="qa-muted">{m.retryNote}</p>}
        {state.ref !== undefined && (
          <p>
            {m.auditRef} <code>{state.ref}</code>
          </p>
        )}
      </div>
    </>
  );
}

export function RefundForm({ userId, charges, initialKey, m }: { userId: string; charges: S['Charge'][]; initialKey: string; m: BillingMessages }) {
  const [state, action, pending] = useActionState<BillingForm<S['RefundRequest']>, FormData>(refundAction, { key: initialKey });
  const open = charges.filter((c) => !c.refunded);
  const b = state.body;
  const charge = charges.find((c) => c.chargeId === b?.chargeId);
  return (
    <form action={action} className="qo-form">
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
              <label>
                {m.chargeId}
                <select name="chargeId" required>
                  {open.map((c) => (
                    <option key={c.chargeId} value={c.chargeId}>
                      {`${c.createdAt.slice(0, 10)} · ${sek(c.amount, m.locale)} · ${c.chargeId}`}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {m.amount}
                <input name="amount" inputMode="decimal" pattern="\d{1,7}([.,]\d{1,2})?" autoComplete="off" />
              </label>
              <label>
                {m.reason}
                <input name="reason" required maxLength={500} />
              </label>
              <button type="submit" name="intent" value="review" disabled={pending}>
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
              <dt>{m.refundAmount}</dt>
              <dd>{b.amount === undefined ? m.rest : sek(b.amount, m.locale)}</dd>
              <dt>{m.reasonShort}</dt>
              <dd>{b.reason}</dd>
            </>
          )
        }
      />
    </form>
  );
}

export function CancelForm({ userId, live, initialKey, m }: { userId: string; live: boolean; initialKey: string; m: BillingMessages }) {
  const [state, action, pending] = useActionState<BillingForm<S['SubscriptionCancelRequest']>, FormData>(cancelAction, { key: initialKey });
  const b = state.body;
  return (
    <form action={action} className="qo-form">
      <input type="hidden" name="userId" value={userId} />
      <Steps
        state={state}
        pending={pending}
        m={m}
        confirm={m.confirmCancel}
        done={m.cancelDone}
        fields={
          !live ? (
            <p>{m.noLive}</p>
          ) : (
            <>
              <fieldset>
                <legend>{m.when}</legend>
                <label>
                  <input type="radio" name="at" value="period_end" defaultChecked /> {m.at.period_end}
                </label>
                <label>
                  <input type="radio" name="at" value="now" /> {m.at.now}
                </label>
              </fieldset>
              <label>
                {m.reason}
                <input name="reason" required maxLength={500} />
              </label>
              <button type="submit" name="intent" value="review" disabled={pending}>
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
