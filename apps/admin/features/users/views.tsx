import type { ReactNode } from 'react';
import { userAction } from './actions';
import type { UserMessages } from './messages';

type Reason = 'required' | 'optional' | 'none';

/** One action form. A danger action is visually apart and says what it does first; the reason field stays required where it was. */
export function ActionForm(p: { userId: string; name: string; label: string; reason: Reason; m: UserMessages; why: string; tone?: 'primary' | 'danger' | undefined; id: string }) {
  const { m } = p;
  return (
    <form action={userAction} className={p.tone === 'danger' ? 'qp-action qp-danger' : 'qp-action'}>
      <input type="hidden" name="userId" value={p.userId} />
      <input type="hidden" name="action" value={p.name} />
      <p id={p.id} className="qa-muted">{p.why}</p>
      {p.reason !== 'none' && (
        <label>
          {p.reason === 'required' ? m.reason : m.reasonOptional}
          <input name="reason" maxLength={500} required={p.reason === 'required'} aria-describedby={p.id} />
        </label>
      )}
      <button type="submit" className={p.tone === 'primary' ? 'qa-primary' : p.tone === 'danger' ? 'qp-danger-btn' : undefined}>
        {p.label}
      </button>
    </form>
  );
}

export function Card({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className="qp-card" aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      {children}
    </section>
  );
}

export function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="qp-dl">
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}
