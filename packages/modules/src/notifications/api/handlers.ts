import { studentFromClaims } from '@qmath/authz';
import type { TokenVerifier } from '@qmath/authz';
import { buildPage, checkMaintenance, hashBody, parseJsonBody, parsePageParams, problems, readBody, readIdempotencyKey } from '@qmath/server';
import type { HttpResult, IdempotencyRunner, MaintenanceChecker } from '@qmath/server';
import type { ModuleDb } from '../../db.js';
import { parsePreferences, toNotification, toPreferences } from '../domain/notifications.js';
import * as repo from '../repo/notifications-repo.js';

const MODULE = 'notifications';
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const PRIVATE_HEADERS = { 'cache-control': 'private, no-store' };

export interface ApiContext {
  correlationId: string;
  /** Request headers with lower-case names. */
  headers: Record<string, string>;
}

export interface NotificationsApiDeps {
  db: ModuleDb;
  maintenance: MaintenanceChecker;
  idempotency: IdempotencyRunner;
  verifyToken: TokenVerifier;
  /** The Supabase access token of the request: `Authorization: Bearer`, else the SSR session cookie. */
  accessToken: (request: Request) => Promise<string | undefined>;
  /** True when every environment variable the module needs is present. */
  configured: () => boolean;
  version: string;
  now?: () => number;
}

export type NotificationsHandler<P = undefined> = (request: Request, ctx: ApiContext, params: P) => Promise<HttpResult>;

export function createNotificationsApi(deps: NotificationsApiDeps) {
  const now = deps.now ?? Date.now;
  const system = { kind: 'system' } as const;

  async function authenticate(request: Request) {
    const problem = await checkMaintenance(deps.maintenance, MODULE, request.method, new URL(request.url).pathname, now());
    if (problem) throw problem;
    const claims = await deps.verifyToken(await deps.accessToken(request));
    return { identity: studentFromClaims(claims), actor: { kind: 'student', claims } as const };
  }

  const ok = (body: unknown): HttpResult => ({ status: 200, body, headers: PRIVATE_HEADERS });
  const noContent: HttpResult = { status: 204, headers: PRIVATE_HEADERS };

  const listInbox: NotificationsHandler = async (request) => {
    const { identity, actor } = await authenticate(request);
    const page = parsePageParams(new URL(request.url).searchParams);
    const rows = await deps.db.run(actor, (tx) => repo.inbox(tx, identity.qmathUserId, page.cursor, page.limit));
    return ok(buildPage(rows.map(toNotification), page.limit, (n) => ({ id: n.notificationId })));
  };

  const getUnreadCount: NotificationsHandler = async (request) => {
    const { identity, actor } = await authenticate(request);
    return ok({ unread: await deps.db.run(actor, (tx) => repo.unreadCount(tx, identity.qmathUserId)) });
  };

  const markRead: NotificationsHandler<{ notificationId: string }> = async (request, _ctx, { notificationId }) => {
    const { identity, actor } = await authenticate(request);
    if (!ULID.test(notificationId)) throw problems.notFound();
    const found = await deps.db.run(actor, (tx) => repo.markRead(tx, identity.qmathUserId, notificationId));
    if (!found) throw problems.notFound();
    return noContent;
  };

  const markAllRead: NotificationsHandler = async (request) => {
    const { identity, actor } = await authenticate(request);
    await deps.db.run(actor, (tx) => repo.markAllRead(tx, identity.qmathUserId));
    return noContent;
  };

  const getPreferences: NotificationsHandler = async (request) => {
    const { identity, actor } = await authenticate(request);
    return ok(toPreferences(await deps.db.run(actor, (tx) => repo.preferences(tx, identity.qmathUserId))));
  };

  const putPreferences: NotificationsHandler = async (request, ctx) => {
    const { identity, actor } = await authenticate(request);
    const raw = await readBody(request);
    const prefs = parsePreferences(parseJsonBody(raw));
    const key = readIdempotencyKey(ctx.headers, false);
    const save = async (): Promise<HttpResult> => {
      await deps.db.run(actor, (tx) => repo.savePreferences(tx, identity.qmathUserId, identity.tenant, prefs));
      return ok(prefs);
    };
    return key === undefined ? save() : deps.idempotency({ scope: identity.qmathUserId, key, bodyHash: hashBody(raw) }, save);
  };

  const getHealth: NotificationsHandler = async () => {
    if (!deps.configured()) throw problems.dependencyUnavailable({ detail: 'Configuration is incomplete' });
    try {
      await deps.db.run(system, repo.healthProbe);
    } catch (error) {
      throw problems.dependencyUnavailable({ detail: 'Database check failed', cause: error });
    }
    return { status: 200, body: { status: 'ok', module: MODULE, version: deps.version }, headers: { 'cache-control': 'no-store' } };
  };

  return { listInbox, getUnreadCount, markRead, markAllRead, getPreferences, putPreferences, getHealth };
}

export type NotificationsApi = ReturnType<typeof createNotificationsApi>;
