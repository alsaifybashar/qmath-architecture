import { sessionAccessToken } from '@qmath/authz';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { requestMessages } from '../../components/console/messages';
import { requireAdmin } from '../../components/console/require-admin';
import { visibleSections, type SectionKey } from '../../components/console/sections';
import { pageSessionClient } from '../../components/console/session';

const FORWARDED = ['x-correlation-id', 'x-vercel-forwarded-for', 'x-real-ip', 'x-forwarded-for'];

type Admin = Awaited<ReturnType<typeof requireAdmin>>;

/** `correlationId` is the route's `x-correlation-id`: the audit rows carry it, so it is the reference an admin searches the audit log by. */
export type AdminResult<T> = ({ ok: true; body: T } | { ok: false; status: number; code: string; extra?: Record<string, unknown> }) & {
  correlationId: string | undefined;
};

type Handler<Args extends unknown[]> = (request: Request, ...args: Args) => Promise<Response>;

/**
 * Runs an `/api/admin/v1` route handler in-process with the session's token, as `checkAdmin` does for `/me`: a console
 * view or action gets exactly the route's checks (aal2, role, step-up) and audit rows, and nothing else.
 */
export async function callAdmin<T, Args extends unknown[]>(
  handler: Handler<Args>,
  path: string,
  init: { method?: string; body?: unknown } = {},
  ...args: Args
): Promise<AdminResult<T>> {
  const [token, incoming] = await Promise.all([pageSessionClient().then(sessionAccessToken), headers()]);
  const forward = new Headers();
  for (const name of FORWARDED) {
    const value = incoming.get(name);
    if (value !== null) forward.set(name, value);
  }
  if (token !== undefined) forward.set('authorization', `Bearer ${token}`);
  if (init.body !== undefined) forward.set('content-type', 'application/json');
  const response = await handler(
    new Request(`http://admin.internal/api/admin/v1${path}`, {
      method: init.method ?? 'GET',
      headers: forward,
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
    ...args,
  );
  const body = (await response.json().catch(() => undefined)) as unknown;
  const correlationId = response.headers.get('x-correlation-id') ?? undefined;
  if (response.ok) return { ok: true, body: body as T, correlationId };
  const { code, extra } = (body ?? {}) as { code?: unknown; extra?: unknown };
  return {
    ok: false,
    status: response.status,
    code: typeof code === 'string' ? code : 'INTERNAL',
    ...(typeof extra === 'object' && extra !== null ? { extra: extra as Record<string, unknown> } : {}),
    correlationId,
  };
}

/** Like the `[section]` page: a section outside the admin's roles is a 404, checked before any route runs. */
export async function requireSection(key: SectionKey): Promise<{ admin: Admin; title: string }> {
  const [admin, { m }] = await Promise.all([requireAdmin(), requestMessages()]);
  if (!visibleSections(admin.groups).includes(key)) notFound();
  return { admin, title: m.sections[key] };
}
