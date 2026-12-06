import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_MAINTENANCE,
  MaintenanceChecker,
  checkMaintenance,
  isMaintenanceExempt,
  parseMaintenanceValue,
  retryAfterFromUntil,
} from '../src/maintenance.js';
import type { MaintenanceSource } from '../src/maintenance.js';

function flagSource(value: unknown): MaintenanceSource {
  return vi.fn<MaintenanceSource>(() => Promise.resolve(value));
}

const ON = { enabled: true, until: '2026-12-02T10:00:00Z', message_en: 'Back soon', message_sv: 'Snart tillbaka' };

describe('parseMaintenanceValue', () => {
  it('parses the flag shape from a JSON string or an object', () => {
    expect(parseMaintenanceValue(JSON.stringify(ON))).toEqual({
      enabled: true,
      until: '2026-12-02T10:00:00Z',
      message: { en: 'Back soon', sv: 'Snart tillbaka' },
    });
    expect(parseMaintenanceValue(ON).enabled).toBe(true);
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
    ['GET', '/api/exams/v1/health'],
    ['GET', '/api/admin/v1/users'],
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
  it('loads the flag for its module', async () => {
    const load = flagSource(ON);
    const checker = new MaintenanceChecker({ module: 'exams', load });
    expect((await checker.get()).enabled).toBe(true);
    expect(load).toHaveBeenCalledWith('exams');
  });

  it('caches for 30 s and then refreshes', async () => {
    let now = 1_000_000;
    const load = flagSource(ON);
    const checker = new MaintenanceChecker({ module: 'exams', load, now: () => now });
    await checker.get();
    now += 29_000;
    await checker.get();
    expect(load).toHaveBeenCalledTimes(1);
    now += 1_000;
    await checker.get();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('shares one in-flight refresh between concurrent callers', async () => {
    const load = flagSource(ON);
    const checker = new MaintenanceChecker({ module: 'exams', load });
    await Promise.all([checker.get(), checker.get(), checker.get()]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('serves the default when no flag is stored', async () => {
    const checker = new MaintenanceChecker({ module: 'exams', load: flagSource(undefined) });
    expect(await checker.get()).toEqual(DEFAULT_MAINTENANCE);
  });

  it('falls back to the bundled default when the source is unreachable', async () => {
    const onError = vi.fn();
    const load = vi.fn<MaintenanceSource>(() => Promise.reject(new Error('ECONNREFUSED')));
    const checker = new MaintenanceChecker({ module: 'exams', load, onError });
    expect(await checker.get()).toEqual(DEFAULT_MAINTENANCE);
    expect(onError).toHaveBeenCalledOnce();
  });

  it('keeps the last good value when a later refresh fails or returns garbage', async () => {
    let now = 0;
    const checker = new MaintenanceChecker({ module: 'exams', load: flagSource(ON), now: () => now, onError: () => undefined });
    expect((await checker.get()).enabled).toBe(true);
    for (const next of [flagSource('garbage'), flagSource({ enabled: 'yes' }), vi.fn<MaintenanceSource>(() => Promise.reject(new Error('timeout')))]) {
      now += 31_000;
      (checker as unknown as { options: { load: MaintenanceSource } }).options.load = next;
      expect((await checker.get()).enabled).toBe(true);
    }
  });

  it('does not retry on every request during an outage', async () => {
    let now = 0;
    const load = vi.fn<MaintenanceSource>(() => Promise.reject(new Error('down')));
    const checker = new MaintenanceChecker({ module: 'exams', load, now: () => now, onError: () => undefined });
    await checker.get();
    now += 5_000;
    await checker.get();
    expect(load).toHaveBeenCalledTimes(1);
  });
});

describe('checkMaintenance', () => {  const now = Date.parse('2026-12-02T09:00:00Z');

  it('returns 503 MAINTENANCE with module, until, Retry-After and the flag message', async () => {
    const checker = new MaintenanceChecker({ module: 'exams', load: flagSource(ON) });
    const problem = await checkMaintenance(checker, 'exams', 'POST', '/exams/v1/exams', now);
    expect(problem?.status).toBe(503);
    expect(problem?.code).toBe('MAINTENANCE');
    expect(problem?.retryAfterSec).toBe(3600);
    expect(problem?.extra).toEqual({ module: 'exams', until: '2026-12-02T10:00:00Z' });
    expect(problem?.bilingual).toEqual({ en: 'Back soon', sv: 'Snart tillbaka' });
  });

  it('uses default bilingual text when the flag has none', async () => {
    const checker = new MaintenanceChecker({ module: 'exams', load: flagSource({ enabled: true }) });
    const problem = await checkMaintenance(checker, 'exams', 'GET', '/exams/v1/exams', now);
    expect(problem?.bilingual.en).toMatch(/maintenance/i);
    expect(problem?.bilingual.sv).toMatch(/underhåll/i);
    expect(problem?.extra).toEqual({ module: 'exams', until: null });
  });

  it('lets health and admin routes through', async () => {
    const checker = new MaintenanceChecker({ module: 'exams', load: flagSource(ON) });
    expect(await checkMaintenance(checker, 'exams', 'GET', '/v1/health', now)).toBeUndefined();
    expect(await checkMaintenance(checker, 'exams', 'POST', '/admin/v1/exams/1/close', now)).toBeUndefined();
  });

  it('passes when the flag is off', async () => {
    const checker = new MaintenanceChecker({ module: 'exams', load: flagSource({ enabled: false }) });
    expect(await checkMaintenance(checker, 'exams', 'GET', '/exams/v1/exams', now)).toBeUndefined();
  });
});
