import { redirect } from 'next/navigation';
import { PageHeader, StatusBadge } from '../../../../components/ui/ui';
import { billingViewMessages } from '../../../../features/billing/billing-view-messages';
import { billingMessages } from '../../../../features/billing/messages';
import { requireSection } from '../../../../features/ops/admin-call';
import '../../../../features/ops/ops.css';
import '../../../../features/people.css';

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/** User search is admin-support only (api.md §4.11), so a finance admin opens a user's billing by ID. */
export default async function BillingPage({ searchParams }: { searchParams: Promise<{ userId?: string }> }) {
  const [{ title }, { userId }, m, v] = await Promise.all([requireSection('billing'), searchParams, billingMessages(), billingViewMessages()]);
  const id = userId?.trim();
  if (id !== undefined && ULID.test(id)) redirect(`/users/${id}/billing`);
  return (
    <>
      <PageHeader title={title} meta={m.lookupLead} />
      <section className="qp-card" aria-labelledby="bl-lookup">
        <h2 id="bl-lookup">{v.lookupTitle}</h2>
        <form className="qp-inline">
          <label>
            {m.userId}
            <input name="userId" required pattern="[0-9A-HJKMNP-TV-Z]{26}" maxLength={26} autoComplete="off" spellCheck={false} defaultValue={id} aria-invalid={id !== undefined} aria-describedby={id === undefined ? undefined : 'bl-bad'} />
          </label>
          <button type="submit" className="qa-primary">
            {m.open}
          </button>
        </form>
        {id !== undefined && (
          <p id="bl-bad" role="alert">
            <StatusBadge tone="bad">{m.badUserId}</StatusBadge>
          </p>
        )}
      </section>
    </>
  );
}
