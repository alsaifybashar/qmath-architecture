import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_MAINTENANCE,
  MaintenanceChecker,
  checkMaintenance,
  isMaintenanceExempt,
  parseMaintenanceValue,
  retryAfterFromUntil,
} from '../src/maintenance.js';
import type { FetchFn } from '../src/maintenance.js';
import { flagFetch } from './helpers.js';

const ON = { enabled: true, until: '2026-12-02T10:00:00Z', message_en: 'Back soon', message_sv: 'Snart tillbaka' };

describe('parseMaintenanceValue', () => {
  it('parses the SSM flag shape', () => {
    expect(parseMaintenanceValue(JSON.stringify(ON))).toEqual({
      enabled: true,
      until: '2026-12-02T10:00:00Z',
      message: { en: 'Back soon', sv: 'Snart tillbaka' },
    });
  });

  it('treats an unparsable until as open-ended and ignores empty messages', () => {
    const state = parseMaintenanceValue('{"enabled":true,"until":"soon","message_en":" "}');
    expect(state).toEqual({ enabled: true, until: null, message: {} });
  });

  it.each(['not json', '[]', 'null', '{"enabled":"yes"}', '{}'])('rejects %s', (raw) => {
    expect(() => parseMaintenanceValue(raw)).toThrow();
  });
});

describe('isMaintenanceExempt', () => {
  it.each([
    ['GET', '/v1/health'],
    ['GET', '/exams/v1/health'],
    ['GET', '/exams/v1/health/'],
    ['GET', '/admin/v1/users'],
    ['POST', '/admin/v1/users/01J/refunds'],
  ])('exempts %s %s', (method, path) => {
    expect(isMaintenanceExempt(method, path)).toBe(true);
  });

  it.each([
    ['POST', '/exams/v1/health'],
    ['GET', '/exams/v1/exams'],
    ['GET', '/administrators/v1/x'],
    ['GET', '/v1/healthy'],
  ])('does not exempt %s %s', (method, path) => {
    expect(isMaintenanceExempt(method, path)).toBe(false);
  });
});

describe('retryAfterFromUntil', () => {
  const now = Date.parse('2026-12-02T09:00:00Z');
  it('counts seconds until the end, capped at one hour', () => {
    expect(retryAfterFromUntil('2026-12-02T09:02:00Z', now)).toBe(120);
    expect(retryAfterFromUntil('2026-12-03T09:00:00Z', now)).toBe(3600);
  });
  it('uses 60 s when open-ended or already past', () => {
    expect(retryAfterFromUntil(null, now)).toBe(60);
    expect(retryAfterFromUntil('2026-12-02T08:00:00Z', now)).toBe(60);
  });
});

describe('MaintenanceChecker', () => {
  beforeEach(() => {
    vi.stubEnv('QMATH_ENV', 'dev');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('reads /qmath/{env}/maintenance/{module} through the extension with the session token', async () => {
    vi.stubEnv('AWS_SESSION_TOKEN', 'tok');
    const fetchFn = flagFetch(ON);
    const checker = new MaintenanceChecker({ module: 'exams', fetchFn });
    expect((await checker.get()).enabled).toBe(true);
    const [url, init] = vi.mocked(fetchFn).mock.calls[0] ?? [];
    expect(url).toBe('http://localhost:2773/systemsmanager/parameters/get?name=%2Fqmath%2Fdev%2Fmaintenance%2Fexams');
    expect(init?.headers).toEqual({ 'X-Aws-Parameters-Secrets-Token': 'tok' });
  });

  it('caches for 30 s and then refreshes', async () => {
    let now = 1_000_000;
    const fetchFn = flagFetch(ON);
    const checker = new MaintenanceChecker({ module: 'exams', fetchFn, now: () => now });
    await checker.get();
    now += 29_000;
    await checker.get();
    expect(fetchFn).toHaveBeenCalledTimes(1);
    now += 1_000;
    await checker.get();
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('shares one in-flight refresh between concurrent callers', async () => {
    const fetchFn = flagFetch(ON);
    const checker = new MaintenanceChecker({ module: 'exams', fetchFn });
    await Promise.all([checker.get(), checker.get(), checker.get()]);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('falls back to the bundled default when the extension is unreachable', async () => {
    const onError = vi.fn();
    const fetchFn = vi.fn<FetchFn>(() => Promise.reject(new Error('ECONNREFUSED')));
    const checker = new MaintenanceChecker({ module: 'exams', fetchFn, onError });
    expect(await checker.get()).toEqual(DEFAULT_MAINTENANCE);
    expect(onError).toHaveBeenCalledOnce();
  });

  it('keeps the last good value when a later refresh fails or returns garbage', async () => {
    let now = 0;
    const good = flagFetch(ON);
    const checker = new MaintenanceChecker({ module: 'exams', fetchFn: good, now: () => now, onError: () => undefined });
    expect((await checker.get()).enabled).toBe(true);
    for (const next of [flagFetch('garbage'), flagFetch(ON, 500), vi.fn<FetchFn>(() => Promise.reject(new Error('timeout')))]) {
      now += 31_000;
      (checker as unknown as { options: { fetchFn: FetchFn } }).options.fetchFn = next;
      expect((await checker.get()).enabled).toBe(true);
    }
  });

  it('does not retry on every request during an outage', async () => {
    let now = 0;
    const fetchFn = vi.fn<FetchFn>(() => Promise.reject(new Error('down')));
    const checker = new MaintenanceChecker({ module: 'exams', fetchFn, now: () => now, onError: () => undefined });
    await checker.get();
    now += 5_000;
    await checker.get();
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('serves the default without any call when QMATH_ENV is unset', async () => {
    vi.stubEnv('QMATH_ENV', '');
    const fetchFn = flagFetch(ON);
    const checker = new MaintenanceChecker({ module: 'exams', fetchFn });
    expect((await checker.get()).enabled).toBe(false);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

describe('checkMaintenance', () => {
  beforeEach(() => {
    vi.stubEnv('QMATH_ENV', 'dev');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  const now = Date.parse('2026-12-02T09:00:00Z');

  it('returns 503 MAINTENANCE with module, until, Retry-After and the flag message', async () => {
    const checker = new MaintenanceChecker({ module: 'exams', fetchFn: flagFetch(ON) });
    const problem = await checkMaintenance(checker, 'exams', 'POST', '/exams/v1/exams', now);
    expect(problem?.status).toBe(503);
    expect(problem?.code).toBe('MAINTENANCE');
    expect(problem?.retryAfterSec).toBe(3600);
    expect(problem?.extra).toEqual({ module: 'exams', until: '2026-12-02T10:00:00Z' });
    expect(problem?.bilingual).toEqual({ en: 'Back soon', sv: 'Snart tillbaka' });
  });

  it('uses default bilingual text when the flag has none', async () => {
    const checker = new MaintenanceChecker({ module: 'exams', fetchFn: flagFetch({ enabled: true }) });
    const problem = await checkMaintenance(checker, 'exams', 'GET', '/exams/v1/exams', now);
    expect(problem?.bilingual.en).toMatch(/maintenance/i);
    expect(problem?.bilingual.sv).toMatch(/underhåll/i);
    expect(problem?.extra).toEqual({ module: 'exams', until: null });
  });

  it('lets health and admin routes through', async () => {
    const fetchFn = flagFetch(ON);
    const checker = new MaintenanceChecker({ module: 'exams', fetchFn });
    expect(await checkMaintenance(checker, 'exams', 'GET', '/v1/health', now)).toBeUndefined();
    expect(await checkMaintenance(checker, 'exams', 'POST', '/admin/v1/exams/1/close', now)).toBeUndefined();
  });

  it('passes when the flag is off', async () => {
    const checker = new MaintenanceChecker({ module: 'exams', fetchFn: flagFetch({ enabled: false }) });
    expect(await checkMaintenance(checker, 'exams', 'GET', '/exams/v1/exams', now)).toBeUndefined();
  });
});
