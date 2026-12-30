import type { AdminComponents } from '@qmath/contracts/api';
import { StatusBadge, type BadgeTone } from '../../components/ui/ui';
import { gdprAction } from './actions';
import { deadlineOf, type GdprState } from './deadline';
import type { GdprViewMessages } from './gdpr-view-messages';
import type { GdprMessages } from './messages';

type GdprRequest = AdminComponents['schemas']['GdprRequest'];

function CodeField({ m }: { m: GdprMessages }) {
  return (
    <label>
      {m.code}
      <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required />
    </label>
  );
}

/** A plain form posting to the Server Action, so the console works without client JavaScript. */
function ActionForm({ action, id, label, stepUp, m, describedBy, why, tone }: { action: string; id: string; label: string; stepUp: boolean; m: GdprMessages; describedBy?: string; why: string; tone?: 'primary' | 'danger' }) {
  return (
    <form action={gdprAction} className={tone === 'danger' ? 'qp-action qp-danger' : 'qp-action'} aria-describedby={describedBy}>
      <p className="qa-muted">{why}</p>
      <input type="hidden" name="action" value={action} />
      <input type="hidden" name="id" value={id} />
      {stepUp ? <CodeField m={m} /> : null}
      <button type="submit" className={tone === 'primary' ? 'qa-primary' : tone === 'danger' ? 'qp-danger-btn' : undefined}>
        {label}
      </button>
    </form>
  );
}

/** Erasure request (pending until a second admin approves) or export, by user ID. */
export function NewRequestForm({ m, v }: { m: GdprMessages; v: GdprViewMessages }) {
  return (
    <section className="qp-card" aria-labelledby="gdpr-new">
      <h2 id="gdpr-new">{m.newRequest}</h2>
      <p className="qa-muted">{v.newLead}</p>
      <form action={gdprAction} className="qp-form">
        <label>
          {m.userId}
          <input name="id" required pattern="[0-9A-HJKMNP-TV-Z]{26}" maxLength={26} autoComplete="off" spellCheck={false} />
        </label>
        <CodeField m={m} />
        <label className="qp-wide">
          {m.reason}
          <input name="reason" maxLength={500} />
        </label>
        <p className="qa-muted qp-wide">{v.consequenceExport}</p>
        <p className="qa-muted qp-wide">{v.consequenceErase}</p>
        <div className="qp-buttons qp-wide">
          <button type="submit" name="action" value="export" className="qa-primary">
            {m.requestExport}
          </button>
          <button type="submit" name="action" value="erase" className="qp-danger-btn">
            {m.requestErasure}
          </button>
        </div>
      </form>
    </section>
  );
}

const TONE: Record<GdprState, BadgeTone> = { open: 'warn', progress: 'info', done: 'good', cancelled: 'neutral', overdue: 'bad', stuck: 'bad' };

/** Requests as a table, in the order given (overdue first); each row links to its handling card below. */
export function RequestTable({ rows, m, v }: { rows: { r: GdprRequest; state: GdprState }[]; m: GdprMessages; v: GdprViewMessages }) {
  return (
    <div className="qp-tablewrap">
      <table className="qp-table">
        <caption>{v.tableCaption}</caption>
        <thead>
          <tr>
            <th scope="col">{v.type}</th>
            <th scope="col">{v.state}</th>
            <th scope="col">{v.deadline}</th>
            <th scope="col">{v.requested}</th>
            <th scope="col">{v.user}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ r, state }) => (
            <tr key={r.requestId} className={state === 'overdue' || state === 'stuck' ? 'qp-row-bad' : undefined}>
              <th scope="row">
                <a href={`#gdpr-${r.requestId}`}>{m.kind[r.kind] ?? r.kind}</a>
              </th>
              <td>
                <StatusBadge tone={TONE[state]}>{v.states[state]}</StatusBadge>
                <span className="qp-sub">{m.statuses[r.status] ?? r.status}</span>
              </td>
              <td>{state === 'done' || state === 'cancelled' || deadlineOf(r) === undefined ? '-' : <time dateTime={deadlineOf(r)}>{deadlineOf(r)?.slice(0, 10)}</time>}</td>
              <td>
                <time dateTime={r.requestedAt}>{r.requestedAt.slice(0, 10)}</time>
              </td>
              <td>
                <code>{r.userId}</code>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** One tracker: status, per-module progress, and the decisions this admin's roles allow. */
export function RequestCard({ r, m, v, canApprove }: { r: GdprRequest; m: GdprMessages; v: GdprViewMessages; canApprove: boolean }) {
  const heading = `gdpr-${r.requestId}`;
  const note = `gdpr-note-${r.requestId}`;
  const pending = r.status === 'PENDING_APPROVAL';
  const failed = r.stuck === true || r.status === 'STUCK' || r.modules.some((x) => x.status === 'FAILED');
  return (
    <section className="qp-card" id={heading} aria-labelledby={`${heading}-h`}>
      <h3 id={`${heading}-h`}>
        {m.kind[r.kind] ?? r.kind} <code>{r.requestId}</code>
      </h3>
      <dl className="qp-dl">
        <div><dt>{m.userId}</dt>
        <dd>
          <code>{r.userId}</code>
        </dd></div>
        <div><dt>{m.status}</dt>
        <dd>{m.statuses[r.status] ?? r.status}</dd></div>
        <div><dt>{m.requestedAt}</dt>
        <dd>
          <time dateTime={r.requestedAt}>{r.requestedAt}</time>
        </dd></div>
        {r.executeAt === undefined ? null : (
          <>
            <div><dt>{m.executeAt}</dt>
            <dd>
              <time dateTime={r.executeAt}>{r.executeAt}</time>
            </dd></div>
          </>
        )}
      </dl>
      {r.stuck === true ? (
        <p role="note">
          <StatusBadge tone="bad">{m.stuck}</StatusBadge>
        </p>
      ) : null}
      {r.modules.length === 0 ? (
        <p className="qa-muted">{m.noModules}</p>
      ) : (
        <table className="qp-table">
          <caption>{m.modules}</caption>
          <tbody>
            {r.modules.map((x) => (
              <tr key={x.module}>
                <th scope="row">{x.module}</th>
                <td>
                  <StatusBadge tone={x.status === 'FAILED' ? 'bad' : x.status === 'DONE' ? 'good' : 'neutral'}>{m.moduleStatuses[x.status] ?? x.status}</StatusBadge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {pending ? (
        <p id={note} className="qa-muted">
          {m.twoPerson}
        </p>
      ) : null}
      {pending && canApprove ? <ActionForm action="approve" id={r.requestId} label={m.approve} stepUp m={m} describedBy={note} why={v.approveWhy} tone="primary" /> : null}
      {pending || r.status === 'GRACE' ? <ActionForm action="cancel" id={r.requestId} label={m.cancel} stepUp m={m} why={v.cancelWhy} /> : null}
      {failed && canApprove ? <ActionForm action="redrive" id={r.requestId} label={m.redrive} stepUp={false} m={m} why={v.redriveWhy} /> : null}
    </section>
  );
}
