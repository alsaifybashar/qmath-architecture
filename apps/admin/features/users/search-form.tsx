"use client";

import Link from "next/link";
import { useActionState } from "react";
import { searchUsers, type SearchState } from "./actions";
import type { UserMessages } from "./messages";

type Labels = Pick<
  UserMessages,
  | "searchLabel"
  | "search"
  | "noMatches"
  | "moreMatches"
  | "searchFailed"
  | "user"
  | "tier"
  | "status"
>;

export function SearchForm({ m }: { m: Labels }) {
  const [state, action, pending] = useActionState<SearchState, FormData>(
    searchUsers,
    { q: "" },
  );
  return (
    <>
      <form action={action} role="search">
        <label>
          {m.searchLabel}{" "}
          <input
            name="q"
            type="search"
            required
            maxLength={254}
            defaultValue={state.q}
            autoComplete="off"
          />
        </label>{" "}
        <button type="submit" disabled={pending}>
          {m.search}
        </button>
      </form>
      <div aria-live="polite">
        {state.failed === true && <p className="qo-error">{m.searchFailed}</p>}
        {state.items?.length === 0 && <p>{m.noMatches}</p>}
        {state.items !== undefined && state.items.length > 0 && (
          <table className="qo-table">
            <thead>
              <tr>
                <th scope="col">{m.user}</th>
                <th scope="col">{m.tier}</th>
                <th scope="col">{m.status}</th>
              </tr>
            </thead>
            <tbody>
              {state.items.map((u) => (
                <tr key={u.userId}>
                  <th scope="row">
                    <Link href={`/users/${u.userId}`}>
                      <code>{u.userId}</code>
                    </Link>
                  </th>
                  <td>{u.tier}</td>
                  <td>{u.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {state.more === true && <p className="qa-muted">{m.moreMatches}</p>}
      </div>
    </>
  );
}
