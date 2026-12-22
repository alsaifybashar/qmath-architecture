export type Plane = 'web' | 'admin';

export interface SecurityHeaderOptions {
  plane: Plane;
  nonce: string;
  /** Supabase project URL; added to `connect-src` (README §9). */
  supabaseUrl?: string | undefined;
  /** Storage's S3 endpoint, where the CMS uploads assets: a hosted project has it on another host than `supabaseUrl`. */
  storageUrl?: string | undefined;
  /** Report-Only for the first 14 days after launch (README §9). */
  reportOnly?: boolean | undefined;
  /** `next dev` needs `unsafe-eval` and a websocket for hot reload. Never set in production. */
  development?: boolean | undefined;
}

export function generateNonce(): string {
  return Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(16))).toString('base64');
}

function supabaseSources(supabaseUrl: string | undefined): string[] {
  if (!supabaseUrl) return [];
  try {
    const url = new URL(supabaseUrl);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return [];
    const ws = url.protocol === 'https:' ? 'wss:' : 'ws:';
    return [url.origin, `${ws}//${url.host}`];
  } catch {
    return [];
  }
}

export function buildCsp(options: SecurityHeaderOptions): string {
  const script = ["'self'", `'nonce-${options.nonce}'`];
  const connect = ["'self'", ...supabaseSources(options.supabaseUrl), ...supabaseSources(options.storageUrl).slice(0, 1)];
  if (options.development) {
    script.push("'unsafe-eval'");
    connect.push('ws:');
  }
  return [
    "default-src 'self'",
    `script-src ${script.join(' ')}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src ${connect.join(' ')}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export function cspHeaderName(reportOnly: boolean | undefined): string {
  return reportOnly ? 'content-security-policy-report-only' : 'content-security-policy';
}

/** CSP, COOP and the other response headers set on every response of both planes. */
export function securityHeaders(options: SecurityHeaderOptions): Record<string, string> {
  const headers: Record<string, string> = {
    [cspHeaderName(options.reportOnly)]: buildCsp(options),
    'cross-origin-opener-policy': 'same-origin',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'strict-origin-when-cross-origin',
    'permissions-policy': 'camera=(), microphone=(), geolocation=()',
    'strict-transport-security': 'max-age=63072000; includeSubDomains',
  };
  if (options.plane === 'admin') headers['x-robots-tag'] = 'noindex, nofollow';
  return headers;
}
