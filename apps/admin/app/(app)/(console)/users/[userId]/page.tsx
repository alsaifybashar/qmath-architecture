import type { AdminComponents } from "@qmath/contracts/api";
import Link from "next/link";
import { GET as getUser } from "../../../../api/admin/v1/users/[userId]/route";
import {
  callAdmin,
  requireSection,
} from "../../../../../features/ops/admin-call";
import { Notice } from "../../../../../features/ops/views";
import { userAction } from "../../../../../features/users/actions";
import { outcome, userMessages } from "../../../../../features/users/messages";
import "../../../../../features/ops/ops.css";

type UserOverview = AdminComponents["schemas"]["UserOverview"];

/** Viewing is audited by the route as `pii.view`; actions show the route's correlation ID as the audit reference. */
export default async function UserPage({
  params,
  searchParams,
}: {
  params: Promise<{ userId: string }>;
  searchParams: Promise<{ done?: string; error?: string; ref?: string }>;
}) {
  await requireSection("users");
  const [{ userId }, q, m] = await Promise.all([
    params,
    searchParams,
    userMessages(),
  ]);
  const user = await callAdmin<
    UserOverview,
    [{ params: Promise<{ userId: string }> }]
  >(
    getUser,
    `/users/${encodeURIComponent(userId)}`,
    {},
    { params: Promise.resolve({ userId }) },
  );
  const action = (
    name: string,
    label: string,
    reason: "required" | "optional" | "none",
  ) => (
    <form action={userAction} className="qo-form">
      <input type="hidden" name="userId" value={userId} />
      <input type="hidden" name="action" value={name} />
      {reason !== "none" && (
        <label>
          {reason === "required" ? m.reason : m.reasonOptional}
          <input
            name="reason"
            maxLength={500}
            required={reason === "required"}
          />
        </label>
      )}
      <button type="submit">{label}</button>
    </form>
  );
  return (
    <>
      <p>
        <Link href="/users">{m.back}</Link>
      </p>
      <h1>
        {m.user} <code>{userId}</code>
      </h1>
      <Notice notice={outcome(m, q)} />
      {q.ref !== undefined && (
        <p>
          {m.auditRef} <code>{q.ref}</code>
        </p>
      )}
      {!user.ok ? (
        <p role="alert" className="qo-error">
          {m.errors[user.code] ?? m.loadFailed}
        </p>
      ) : (
        <>
          <dl>
            <dt>{m.status}</dt>
            <dd>{user.body.status}</dd>
            <dt>{m.tier}</dt>
            <dd>{user.body.tier}</dd>
            <dt>{m.locale}</dt>
            <dd>{user.body.locale}</dd>
            <dt>{m.createdAt}</dt>
            <dd>{user.body.createdAt}</dd>
            {user.body.lastActiveAt !== undefined && (
              <>
                <dt>{m.lastActiveAt}</dt>
                <dd>{user.body.lastActiveAt}</dd>
              </>
            )}
            {user.body.flags !== undefined && user.body.flags.length > 0 && (
              <>
                <dt>{m.flags}</dt>
                <dd>{user.body.flags.join(", ")}</dd>
              </>
            )}
          </dl>
          {user.body.status === "active" &&
            action("suspend", m.suspend, "required")}
          {user.body.status === "suspended" &&
            action("reinstate", m.reinstate, "optional")}
          {user.body.status !== "deleted" &&
            action("export", m.exportData, "none")}
        </>
      )}
    </>
  );
}
