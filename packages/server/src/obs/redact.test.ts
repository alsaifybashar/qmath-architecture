import { describe, expect, it } from 'vitest';
import { isSensitiveKey, redact, scrubString } from './redact.js';

describe('redact', () => {
  it('masks the keys README §13 names, in any case or separator style', () => {
    const out = redact({
      email: 'a@b.se',
      Name: 'Eva',
      prompt: 'hi',
      answer: '42',
      Authorization: 'Bearer abcdefghijkl',
      'set-cookie': 'x=1',
      access_token: 't',
      examId: '01HZXXXXXXXXXXXXXXXXXXXXXX',
    });
    expect(out).toEqual({
      email: '[redacted]',
      Name: '[redacted]',
      prompt: '[redacted]',
      answer: '[redacted]',
      Authorization: '[redacted]',
      'set-cookie': '[redacted]',
      access_token: '[redacted]',
      examId: '01HZXXXXXXXXXXXXXXXXXXXXXX',
    });
  });

  it('recurses into arrays and objects', () => {
    expect(redact({ rows: [{ email: 'a@b.se', ok: true }] })).toEqual({ rows: [{ email: '[redacted]', ok: true }] });
  });

  it('masks e-mail addresses, JWTs and bearer tokens inside strings', () => {
    const jwt = ['eyJ' + 'hbGciOiJIUzI1NiJ9', 'eyJ' + 'zdWIiOiIxMjM0NTY3ODkwIn0', 'abcdefghij'].join('.');
    expect(scrubString(`mail eva@example.se failed`)).toBe('mail [email] failed');
    expect(scrubString(`token ${jwt}`)).toBe('token [token]');
    expect(scrubString('Authorization: Bearer abcdefgh12345')).toBe('Authorization: Bearer [token]');
    expect(scrubString('GET https://qmath.se/api/planner/v1/ical/k3Yq9-abc_DEF.ics?x=1')).toBe('GET https://qmath.se/api/planner/v1/ical/[token]?x=1');
    expect(redact({ data: { 'url.full': '/api/planner/v1/ical/k3Yq9abc' } })).toEqual({ data: { 'url.full': '/api/planner/v1/ical/[token]' } });
    expect(scrubString('POST /api/notifications/v1/unsubscribe?token=01JF8Z.reminders.aB-c_9&x=1')).toBe('POST /api/notifications/v1/unsubscribe?token=[token]&x=1');
    expect(redact({ data: { 'url.full': 'https://qmath.se/api/notifications/v1/unsubscribe?a=1&TOKEN=s3cr3t#f' } })).toEqual({
      data: { 'url.full': 'https://qmath.se/api/notifications/v1/unsubscribe?a=1&TOKEN=[token]#f' },
    });
  });

  it('reduces an Error to its name, survives cycles and caps depth', () => {
    const loop: Record<string, unknown> = {};
    loop['self'] = loop;
    expect(redact({ err: new TypeError('secret text'), loop })).toEqual({ err: { errorName: 'TypeError' }, loop: { self: '[circular]' } });
    const deep = { a: { b: { c: { d: { e: { f: { g: 1 } } } } } } };
    expect(JSON.stringify(redact(deep))).toContain('[truncated]');
  });

  it('does not treat unrelated keys as sensitive', () => {
    expect(isSensitiveKey('errorName')).toBe(false);
    expect(isSensitiveKey('correlationId')).toBe(false);
    expect(isSensitiveKey('E-Mail')).toBe(true);
  });
});
