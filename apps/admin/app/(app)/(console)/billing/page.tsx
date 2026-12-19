import { redirect } from 'next/navigation';
import { billingMessages } from '../../../../features/billing/messages';
import { requireSection } from '../../../../features/ops/admin-call';
import '../../../../features/ops/ops.css';

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/** User search is admin-support only (api.md §4.11), so a finance admin opens a user's billing by ID. */
export default async function BillingPage({ searchParams }: { searchParams: Promise<{ userId?: string }> }) {
  const [{ title }, { userId }, m] = await Promise.all([requireSection('billing'), searchParams, billingMessages()]);
  const id = userId?.trim();
  if (id !== undefined && ULID.test(id)) redirect(`/users/${id}/billing`);
  return (
    <>
      <h1>{title}</h1>
      <p>{m.lookupLead}</p>
      <form className="qo-form">
        <label>
          {m.userId}
          <input name="userId" required pattern="[0-9A-HJKMNP-TV-Z]{26}" maxLength={26} autoComplete="off" spellCheck={false} defaultValue={id} />
        </label>
        <button type="submit">{m.open}</button>
      </form>
      {id !== undefined && (
        <p role="alert" className="qo-error">
          {m.badUserId}
        </p>
      )}
    </>
  );
}
