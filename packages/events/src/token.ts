import { createHmac, timingSafeEqual } from 'node:crypto';
import type { SharedSecrets } from '@qmath/server';

/** The bearer pg_net sends is valid this many seconds either side of its timestamp. */
export const CONSUMER_TOKEN_MAX_SKEW_SEC = 60;

const TOKEN_RE = /^Bearer v1\.(\d{1,12})\.([0-9a-f]{64})$/;

function mac(secret: string, module: string, ts: string): Buffer {
  return createHmac('sha256', secret).update(`${module}.${ts}`, 'utf8').digest();
}

/** The token `platform.trigger_consumers()` builds: `v1.<unix seconds>.<hex HMAC-SHA256(secret, "<module>.<ts>")>`. */
export function signConsumerToken(module: string, secret: string, nowSec: number): string {
  const ts = String(Math.floor(nowSec));
  return `v1.${ts}.${mac(secret, module, ts).toString('hex')}`;
}

/**
 * Checks the `Authorization` header of `POST /api/internal/consumers/{module}`. The HMAC binds the module, so a token
 * for one consumer route does not open another. Both the current and the previous secret are always checked, so
 * rotation needs no downtime. An empty secret is never accepted: an HMAC under an empty key is forgeable. A token can be reused within its window; that only triggers another idempotent drain.
 */
export function verifyConsumerToken(
  authorization: string | null | undefined,
  module: string,
  secrets: SharedSecrets,
  nowSec: number = Date.now() / 1000,
): boolean {
  if (secrets.current === '') return false;
  const match = TOKEN_RE.exec(authorization ?? '');
  if (match === null) return false;
  const ts = match[1] as string;
  if (Math.abs(Math.floor(nowSec) - Number(ts)) > CONSUMER_TOKEN_MAX_SKEW_SEC) return false;
  const presented = Buffer.from(match[2] as string, 'hex');
  const current = timingSafeEqual(presented, mac(secrets.current, module, ts));
  const previous = secrets.previous === undefined || secrets.previous === '' ? false : timingSafeEqual(presented, mac(secrets.previous, module, ts));
  return current || previous;
}
