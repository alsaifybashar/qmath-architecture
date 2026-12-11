import { describe, expect, it } from 'vitest';
import { MaintenanceChecker } from '@qmath/server';
import { fakeDb } from './fake-db.test-helper.js';
import { applyConfigDeployed, maintenanceSource } from './maintenance.js';

describe('applyConfigDeployed', () => {
  it('stores whether this module is in the set, guarded by event time', async () => {
    const { db, calls } = fakeDb();
    await db.run({ kind: 'system' }, (tx) =>
      applyConfigDeployed(tx, 'profile', { version: '7', modulesInMaintenance: ['profile', 'exams'] }, '2026-12-11T10:00:00Z'),
    );
    await db.run({ kind: 'system' }, (tx) => applyConfigDeployed(tx, 'content', { version: '7', modulesInMaintenance: ['profile'] }, '2026-12-11T10:00:00Z'));
    expect(calls[0]?.values).toEqual(['profile', true, '7', '2026-12-11T10:00:00Z']);
    expect(calls[0]?.text).toContain('maintenance_state.event_time < excluded.event_time');
    expect(calls[1]?.values).toEqual(['content', false, '7', '2026-12-11T10:00:00Z']);
  });
});

describe('maintenanceSource', () => {
  it('returns the stored state, or undefined when no event arrived yet', async () => {
    expect(await maintenanceSource(fakeDb(() => [{ enabled: true }]).db, 'profile')('profile')).toEqual({ enabled: true, until: null });
    expect(await maintenanceSource(fakeDb(() => []).db, 'profile')('profile')).toBeUndefined();
  });

  it('lets the checker keep serving when the copy cannot be read', async () => {
    const errors: unknown[] = [];
    const checker = new MaintenanceChecker({
      module: 'profile',
      load: maintenanceSource(fakeDb(() => new Error('db down')).db, 'profile'),
      onError: (e) => errors.push(e),
    });
    expect((await checker.get()).enabled).toBe(false);
    expect(errors).toHaveLength(1);
  });
});
