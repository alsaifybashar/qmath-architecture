'use client';

import Link from 'next/link';
import { useActionState } from 'react';
import { StatusBadge } from '../../components/ui/ui';
import { searchUsers, type SearchState } from './actions';
import type { UserMessages } from './messages';
import type { PeopleMessages } from './people-messages';
import { accountTone, word } from './state';

type Labels = Pick<UserMessages, 'searchLabel' | 'search' | 'noMatches' | 'moreMatches' | 'searchFailed' | 'user' | 'tier' | 'status'>;

export function SearchForm({ m, v }: { m: Labels; v: PeopleMessages }) {
  const [state, action, pending] = useActionState<SearchState, FormData>(searchUsers, { q: '' });
  return (
    <>
      <section className="qp-card" aria-labelledby="user-search">
        <h2 id="user-search">{v.searchTitle}</h2>
        <p className="qa-muted" id="user-search-hint">{v.searchHint}</p>
        <form action={action} role="search" className="qp-inline">
          <label>
            {m.searchLabel}
            <input name="q" type="search" required maxLength={254} defaultValue={state.q} autoComplete="off" aria-describedby="user-search-hint" />
          </label>
          <button type="submit" className="qa-primary" disabled={pending}>
            {m.search}
          </button>
        </form>
      </section>
      <div aria-live="polite" className="qp-results">
        {state.failed === true && (
          <p role="alert" className="qp-notice qp-notice-bad">
            <StatusBadge tone="bad">{m.searchFailed}</StatusBadge>
          </p>
        )}
        {state.items === undefined && state.failed !== true && <p className="qp-empty">{v.idle}</p>}
        {state.items?.length === 0 && (
          <div className="qp-empty">
            <p><strong>{m.noMatches}</strong></p>
            <p className="qa-muted">{v.noMatchesHelp}</p>
          </div>
        )}
        {state.items !== undefined && state.items.length > 0 && (
          <div className="qp-tablewrap">
            <table className="qp-table">
              <caption>
                {v.resultsCaption} <span className="qa-muted">{v.resultCount.replace('{n}', String(state.items.length))}</span>
              </caption>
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
                    <td>{word(v.tiers, u.tier)}</td>
                    <td>
                      <StatusBadge tone={accountTone(u.status)}>{word(v.states, u.status)}</StatusBadge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {state.more === true && <p className="qa-muted">{m.moreMatches}</p>}
      </div>
    </>
  );
}
