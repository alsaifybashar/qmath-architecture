import { describe, expect, it } from 'vitest';
import { buildCsp, generateNonce, securityHeaders } from './security.js';

describe('security headers', () => {
  it('generates a fresh base64 nonce per call', () => {
    const a = generateNonce();
    expect(a).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(generateNonce()).not.toBe(a);
  });

  it('builds a nonce CSP without unsafe-eval and with the Supabase project in connect-src', () => {
    const csp = buildCsp({ plane: 'web', nonce: 'abc', supabaseUrl: 'https://proj.supabase.co/' });
    expect(csp).toContain("script-src 'self' 'nonce-abc'");
    expect(csp).not.toContain('unsafe-eval');
    expect(csp).toContain("connect-src 'self' https://proj.supabase.co wss://proj.supabase.co");
    expect(csp).toContain("frame-ancestors 'none'");
  });

  it('adds only the origin of the Storage endpoint', () => {
    const csp = buildCsp({ plane: 'admin', nonce: 'n', supabaseUrl: 'https://proj.supabase.co', storageUrl: 'https://proj.storage.supabase.co/storage/v1/s3' });
    expect(csp).toContain("connect-src 'self' https://proj.supabase.co wss://proj.supabase.co https://proj.storage.supabase.co;");
  });

  it('ignores a malformed Supabase URL', () => {
    expect(buildCsp({ plane: 'web', nonce: 'n', supabaseUrl: 'not a url' })).toContain("connect-src 'self';");
  });

  it('allows unsafe-eval only in development', () => {
    expect(buildCsp({ plane: 'web', nonce: 'n', development: true })).toContain("'unsafe-eval'");
    expect(buildCsp({ plane: 'web', nonce: 'n' })).not.toContain("'unsafe-eval'");
  });

  it('sets COOP, and uses the report-only header when asked', () => {
    const enforced = securityHeaders({ plane: 'web', nonce: 'n' });
    expect(enforced['cross-origin-opener-policy']).toBe('same-origin');
    expect(enforced['content-security-policy']).toBeDefined();
    expect(enforced['x-robots-tag']).toBeUndefined();
    const reportOnly = securityHeaders({ plane: 'admin', nonce: 'n', reportOnly: true });
    expect(reportOnly['content-security-policy']).toBeUndefined();
    expect(reportOnly['content-security-policy-report-only']).toBeDefined();
    expect(reportOnly['x-robots-tag']).toContain('noindex');
  });
});
