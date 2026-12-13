import { createHmac } from 'node:crypto';
import { checkMaintenance, matchesSecret, problems, readBody } from '@qmath/server';
import type { HttpResult, MaintenanceChecker, SharedSecrets } from '@qmath/server';
import type { ModuleDb } from '../../db.js';
import type { NotificationKind } from '../events/handlers.js';

/** Preference column per kind (notifications.preferences). The token can only name one of these. */
const COLUMN: Record<NotificationKind, string> = {
  reminders: 'reminders',
  digest: 'digest',
  achievements: 'achievements',
  examResults: 'exam_results',
  billing: 'billing',
  product: 'product',
};
const TOKEN = /^([0-9A-HJKMNP-TV-Z]{26})\.([A-Za-z]{1,20})\.([A-Za-z0-9_-]{43})$/;

const mac = (secret: string, userId: string, kind: string) =>
  createHmac('sha256', secret).update(`qmath.unsubscribe.v1.${userId}.${kind}`, 'utf8').digest('base64url');

/** `<userId>.<kind>.<HMAC-SHA256>`: switches off one kind for one student. No expiry: an old email's link keeps working. */
export const unsubscribeToken = (secret: string, userId: string, kind: NotificationKind): string => `${userId}.${kind}.${mac(secret, userId, kind)}`;

/** The student and kind a token names, or undefined unless its MAC matches the current or previous secret. */
export function verifyUnsubscribeToken(token: string, secrets: SharedSecrets): { userId: string; kind: NotificationKind } | undefined {
  const m = TOKEN.exec(token);
  if (!m) return undefined;
  const [, userId = '', kind = '', sig] = m;
  if (!Object.hasOwn(COLUMN, kind)) return undefined;
  const expected = { current: mac(secrets.current, userId, kind), previous: secrets.previous && mac(secrets.previous, userId, kind) };
  return secrets.current !== '' && matchesSecret(sig, expected) ? { userId, kind: kind as NotificationKind } : undefined;
}

export interface UnsubscribeDeps {
  db: ModuleDb;
  maintenance: MaintenanceChecker;
  secrets: () => SharedSecrets;
  now?: () => number;
}

/**
 * `POST /api/notifications/v1/unsubscribe` (api.md §4.8, `signed-token`). The token comes from the body (JSON or form);
 * an RFC 8058 one-click POST sends only `List-Unsubscribe=One-Click`, so the token may also be in the query of the
 * List-Unsubscribe URL. Answers 204 whether or not the switch was already off; 401 for a bad token.
 */
export function createUnsubscribe(deps: UnsubscribeDeps) {
  const now = deps.now ?? Date.now;
  return async (request: Request): Promise<HttpResult> => {
    const url = new URL(request.url);
    const problem = await checkMaintenance(deps.maintenance, 'notifications', request.method, url.pathname, now());
    if (problem) throw problem;
    const raw = await readBody(request);
    const token = tokenFrom(raw, request.headers.get('content-type') ?? '') ?? url.searchParams.get('token') ?? '';
    const target = verifyUnsubscribeToken(token, deps.secrets());
    if (!target) throw problems.unauthenticated();
    await deps.db.run({ kind: 'system' }, async (tx) => {
      // An erased student has no preferences left to change, and none may be recreated.
      if ((await tx.query('select 1 from notifications.tombstones where user_id = $1', [target.userId])).rows.length > 0) return;
      const column = COLUMN[target.kind];
      await tx.query(
        `insert into notifications.preferences (user_id, ${column}) values ($1, false)
         on conflict (user_id) do update set ${column} = false`,
        [target.userId],
      );
    });
    return { status: 204, headers: { 'cache-control': 'no-store' } };
  };
}

function tokenFrom(raw: string, contentType: string): string | undefined {
  if (raw === '') return undefined;
  if (contentType.startsWith('application/x-www-form-urlencoded')) return new URLSearchParams(raw).get('token') ?? undefined;
  try {
    const body: unknown = JSON.parse(raw);
    const token = (body as { token?: unknown } | null)?.token;
    return typeof token === 'string' ? token : undefined;
  } catch {
    throw problems.validationFailed([{ path: '', message: 'body must be JSON or form-encoded' }]);
  }
}
