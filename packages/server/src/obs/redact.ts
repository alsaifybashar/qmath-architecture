const REDACTED = '[redacted]';
const MAX_DEPTH = 6;

/** Keys whose values are never logged or sent to Sentry (README §13). Compared lower-case with `-` and `_` removed. */
const SENSITIVE_KEYS = new Set([
  'email',
  'name',
  'firstname',
  'lastname',
  'displayname',
  'prompt',
  'answer',
  'message',
  'authorization',
  'cookie',
  'setcookie',
  'token',
  'accesstoken',
  'refreshtoken',
  'idtoken',
  'password',
  'secret',
  'apikey',
  'ip',
  'phone',
  'xforwardedfor',
  'body',
  'text',
  'content',
  'question',
  'query',
]);

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const JWT = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g;
// api.md §2.1: the iCal token is a bearer secret in the path.
const ICAL_PATH = /(\/ical\/)[^/?#\s]+/gi;
// api.md (CON-06): the unsubscribe token is a bearer secret in `?token=`.
const TOKEN_QUERY = /([?&]token=)[^&#\s]+/gi;
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi;

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEYS.has(key.toLowerCase().replace(/[-_]/g, ''));
}

/** Masks e-mail addresses, JWTs, bearer tokens and iCal and `?token=` tokens that ended up inside a free-text string. */
export function scrubString(value: string): string {
  return value.replace(ICAL_PATH, '$1[token]').replace(TOKEN_QUERY, '$1[token]').replace(JWT, '[token]').replace(BEARER, 'Bearer [token]').replace(EMAIL, '[email]');
}

/** Deep copy with sensitive keys masked and strings scrubbed. Handles cycles and caps depth. */
export function redact(value: unknown, depth = 0, seen: WeakSet<object> = new WeakSet()): unknown {
  if (typeof value === 'string') return scrubString(value);
  if (value === null || typeof value !== 'object') return typeof value === 'function' || typeof value === 'symbol' ? undefined : value;
  if (value instanceof Error) return { errorName: value.name };
  if (seen.has(value)) return '[circular]';
  if (depth >= MAX_DEPTH) return '[truncated]';
  seen.add(value);
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1, seen));
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) {
    out[key] = isSensitiveKey(key) ? REDACTED : redact(inner, depth + 1, seen);
  }
  return out;
}
