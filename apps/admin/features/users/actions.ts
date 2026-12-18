'use server';

import type { AdminComponents } from '@qmath/contracts/api';
import { redirect } from 'next/navigation';
import { GET as searchRoute } from '../../app/api/admin/v1/users/route';
import { POST as revokeRoute } from '../../app/api/admin/v1/users/[userId]/complimentary/revoke/route';
import { POST as exportRoute } from '../../app/api/admin/v1/users/[userId]/exports/route';
import { POST as reinstateRoute } from '../../app/api/admin/v1/users/[userId]/reinstate/route';
import { POST as suspendRoute } from '../../app/api/admin/v1/users/[userId]/suspend/route';
import { callAdmin } from '../ops/admin-call';

type UserSearchPage = AdminComponents['schemas']['UserSearchPage'];

export interface SearchState {
  q: string;
  items?: UserSearchPage['items'];
  more?: boolean;
  failed?: boolean;
}

/**
 * A Server Action, not a `?q=` page, so an e-mail address never sits in a URL, browser history or access log.
 * Server Actions can be called directly: the route checks the role and the query again.
 */
export async function searchUsers(_previous: SearchState, formData: FormData): Promise<SearchState> {
  const q = String(formData.get('q') ?? '').trim();
  if (q === '') return { q };
  const r = await callAdmin<UserSearchPage, []>(searchRoute, `/users?q=${encodeURIComponent(q)}`);
  // shortcut: first page only (the route's default 20); a support search that needs more should be narrower.
  return r.ok ? { q, items: r.body.items, more: r.body.nextCursor !== null } : { q, failed: true };
}

const ACTIONS = {
  suspend: suspendRoute,
  reinstate: reinstateRoute,
  export: exportRoute,
  'complimentary/revoke': revokeRoute,
} as const;

/** One form handler for the account actions; the route decides who may do what and records the reason. */
export async function userAction(formData: FormData): Promise<void> {
  const userId = String(formData.get('userId') ?? '');
  const action = String(formData.get('action') ?? '') as keyof typeof ACTIONS;
  const handler = Object.hasOwn(ACTIONS, action) ? ACTIONS[action] : undefined;
  if (handler === undefined || userId === '') redirect('/users');
  const reason = String(formData.get('reason') ?? '').trim();
  // The reinstate route reads an empty body as "no reason"; `{}` would fail its validation.
  const body = action === 'export' || (action === 'reinstate' && reason === '') ? undefined : { reason };
  const r = await callAdmin(
    handler,
    `/users/${encodeURIComponent(userId)}/${action === 'export' ? 'exports' : action}`,
    { method: 'POST', ...(body === undefined ? {} : { body }) },
    { params: Promise.resolve({ userId }) },
  );
  const ref = r.correlationId === undefined ? '' : `&ref=${encodeURIComponent(r.correlationId)}`;
  redirect(`/users/${encodeURIComponent(userId)}?${r.ok ? `done=${action}` : `error=${encodeURIComponent(r.code)}`}${ref}`);
}
