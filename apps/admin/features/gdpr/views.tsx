import type { AdminComponents } from '@qmath/contracts/api';
import { gdprAction } from './actions';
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
function ActionForm({ action, id, label, stepUp, m, describedBy }: { action: string; id: string; label: string; stepUp: boolean; m: GdprMessages; describedBy?: string }) {
  return (
    <form action={gdprAction} className="qo-form" aria-describedby={describedBy}>
      <input type="hidden" name="action" value={action} />
      <input type="hidden" name="id" value={id} />
      {stepUp ? <CodeField m={m} /> : null}
      <button type="submit">{label}</button>
    </form>
  );
}

/** Erasure request (pending until a second admin approves) or export, by user ID. */
export function NewRequestForm({ m }: { m: GdprMessages }) {
  return (
    <section aria-labelledby="gdpr-new">
      <h2 id="gdpr-new">{m.newRequest}</h2>
      <form action={gdprAction} className="qo-form">
        <label>
          {m.userId}
          <input name="id" required pattern="[0-9A-HJKMNP-TV-Z]{26}" maxLength={26} autoComplete="off" spellCheck={false} />
        </label>
        <label>
          {m.reason}
          <input name="reason" maxLength={500} />
        </label>
        <CodeField m={m} />
        <button type="submit" name="action" value="erase">
          {m.requestErasure}
        </button>
        <button type="submit" name="action" value="export">
          {m.requestExport}
        </button>
      </form>
    </section>
  );
}

/** One tracker: status, per-module progress, and the decisions this admin's roles allow. */
export function RequestCard({ r, m, canApprove }: { r: GdprRequest; m: GdprMessages; canApprove: boolean }) {
  const heading = `gdpr-${r.requestId}`;
  const note = `gdpr-note-${r.requestId}`;
  const pending = r.status === 'PENDING_APPROVAL';
  const failed = r.stuck === true || r.status === 'STUCK' || r.modules.some((x) => x.status === 'FAILED');
  return (
    <section aria-labelledby={heading}>
      <h3 id={heading}>
        {m.kind[r.kind] ?? r.kind} <code>{r.requestId}</code>
      </h3>
      <dl>
        <dt>{m.userId}</dt>
        <dd>
          <code>{r.userId}</code>
        </dd>
        <dt>{m.status}</dt>
        <dd>{m.statuses[r.status] ?? r.status}</dd>
        <dt>{m.requestedAt}</dt>
        <dd>
          <time dateTime={r.requestedAt}>{r.requestedAt}</time>
        </dd>
        {r.executeAt === undefined ? null : (
          <>
            <dt>{m.executeAt}</dt>
            <dd>
              <time dateTime={r.executeAt}>{r.executeAt}</time>
            </dd>
          </>
        )}
      </dl>
      {r.stuck === true ? (
        <p role="note" className="qo-error">
          {m.stuck}
        </p>
      ) : null}
      {r.modules.length === 0 ? (
        <p className="qa-muted">{m.noModules}</p>
      ) : (
        <table className="qo-table">
          <caption>{m.modules}</caption>
          <tbody>
            {r.modules.map((x) => (
              <tr key={x.module}>
                <th scope="row">{x.module}</th>
                <td className={x.status === 'FAILED' ? 'qo-critical' : x.status === 'DONE' ? 'qo-good' : undefined}>{m.moduleStatuses[x.status] ?? x.status}</td>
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
      {pending && canApprove ? <ActionForm action="approve" id={r.requestId} label={m.approve} stepUp m={m} describedBy={note} /> : null}
      {pending || r.status === 'GRACE' ? <ActionForm action="cancel" id={r.requestId} label={m.cancel} stepUp m={m} /> : null}
      {failed && canApprove ? <ActionForm action="redrive" id={r.requestId} label={m.redrive} stepUp={false} m={m} /> : null}
    </section>
  );
}
