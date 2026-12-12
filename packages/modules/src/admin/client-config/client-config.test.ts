import { describe, expect, it } from 'vitest';
import type { PutObjectCommand } from '@aws-sdk/client-s3';
import { invoke } from '../api/admin.test-helper.js';
import { buildConfigApi, flagRow, maintRow, put } from '../api/config.test-helper.js';
import { buildClientConfig, s3ClientConfigPublisher } from './index.js';

const env = { SUPABASE_S3_ENDPOINT: 'https://s3.invalid', SUPABASE_S3_ACCESS_KEY_ID: 'id', SUPABASE_S3_SECRET_ACCESS_KEY: 'secret' };

describe('buildClientConfig', () => {
  it('lists only modules flagged off or in maintenance, with the message only when both languages are set', () => {
    const config = buildClientConfig(
      [flagRow({ key: 'module.planner', enabled: false }), flagRow({ key: 'module.exams', enabled: true }), flagRow({ key: 'new-dashboard', enabled: false })],
      [
        maintRow({ module: 'billing', message_en: 'Down', message_sv: 'Nere' }),
        maintRow({ module: 'tutor', message_en: 'Down', message_sv: null }),
        maintRow({ module: 'exams', enabled: false, message_en: 'Old', message_sv: 'Gammal' }),
      ],
    );
    expect(config).toEqual({
      modules: { tutor: { maintenance: true }, planner: { enabled: false }, billing: { maintenance: true, message: { en: 'Down', sv: 'Nere' } } },
    });
  });

  it('carries no personal data: no admin IDs, versions or timestamps', () => {
    const json = JSON.stringify(buildClientConfig([flagRow({ key: 'module.planner' })], [maintRow({ updated_at: new Date('2026-12-02T10:00:00Z') })]));
    expect(json).not.toMatch(/admin|version|2026|updated|flag_id/i);
  });
});

describe('s3ClientConfigPublisher', () => {
  it('writes client.json to the public bucket with a short Cache-Control', async () => {
    const sent: PutObjectCommand[] = [];
    await s3ClientConfigPublisher(env, async (c) => void sent.push(c))({ modules: {} }, 'corr');
    expect(sent[0]?.input).toMatchObject({
      Bucket: 'client-config', Key: 'client.json', Body: '{"modules":{}}', ContentType: 'application/json', CacheControl: 'public, max-age=60, s-maxage=60',
    });
  });

  it('fails closed without its env vars: logs and skips, never throws', async () => {
    const logs: Record<string, unknown>[] = [];
    await expect(s3ClientConfigPublisher({ SUPABASE_S3_ENDPOINT: 'https://s3.invalid' }, undefined, (e) => void logs.push(e))({ modules: {} }, 'corr')).resolves.toBeUndefined();
    expect(logs).toEqual([{ msg: 'client config not published: storage is not configured', correlationId: 'corr' }]);
  });

  it('retries a failed write, logs each failure and never throws', async () => {
    const logs: Record<string, unknown>[] = [];
    let calls = 0;
    const failing = async () => {
      calls++;
      throw new Error('storage down');
    };
    await expect(s3ClientConfigPublisher(env, failing, (e) => void logs.push(e))({ modules: {} }, 'corr')).resolves.toBeUndefined();
    expect(calls).toBe(3);
    expect(logs.map((l) => l['attempt'])).toEqual([1, 2, 3]);
  });
});

describe('publishing from the config routes', () => {
  it('publishes the committed state after a maintenance change', async () => {
    const { api, published } = buildConfigApi({ flags: [flagRow({ key: 'module.planner', enabled: false })] });
    const body = { enabled: true, message_en: 'Upgrade', message_sv: 'Uppgradering' };
    const result = await invoke(api.putMaintenance, put('/v1/maintenance/exams', body, { token: 'good' }), { params: Promise.resolve({ module: 'exams' }) });
    expect(result.status).toBe(200);
    expect(published).toEqual([{ modules: { exams: { maintenance: true, message: { en: 'Upgrade', sv: 'Uppgradering' } }, planner: { enabled: false } } }]);
  });

  it('keeps the flag change when publishing fails', async () => {
    const { api, state } = buildConfigApi({
      flags: [flagRow({ key: 'module.planner' })],
      publishClientConfig: s3ClientConfigPublisher(env, async () => Promise.reject(new Error('storage down')), () => undefined),
    });
    const result = await invoke(api.putFlag, put('/v1/flags/module.planner', { enabled: true }, { token: 'good' }), { params: Promise.resolve({ flagKey: 'module.planner' }) });
    expect(result.status).toBe(200);
    expect(state.flags[0]).toMatchObject({ enabled: true, version: 4 });
    expect(state.outbox).toHaveLength(1);
  });

  it('publishes nothing when the change is refused', async () => {
    const { api, published } = buildConfigApi();
    const result = await invoke(api.putFlag, put('/v1/flags/module.planner', { enabled: true }, { token: 'good' }), { params: Promise.resolve({ flagKey: 'module.planner' }) });
    expect(result.status).toBe(404);
    expect(published).toEqual([]);
  });
});
