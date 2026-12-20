import { GetObjectCommand, type DeleteObjectsCommand, type PutObjectCommand } from '@aws-sdk/client-s3';
import { assertPublishable } from '@qmath/events';
import { ProblemError } from '@qmath/server';
import { describe, expect, it } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import { archiveKey, assembleExports, expireExports, runExportJob, s3ExportStore, type ExportStore } from './exports.js';
import { unzip } from './zip.test-helper.js';

const REQ = '01JTESTEXP0RT0000000000000A';
const USER = '01JTESTVSER00000000000000A';
const NOW = new Date('2026-12-20T10:00:00.456Z');
const EXPIRES = new Date('2026-12-27T10:00:00Z');
const tracker = { request_id: REQ, user_id: USER, participants: ['billing', 'content'], status: 'READY' };

function memoryStore(objects: Record<string, string> = {}, failOn?: 'get' | 'put' | 'delete') {
  const files = new Map(Object.entries(objects).map(([k, v]) => [k, Buffer.from(v)]));
  const fail = (op: string) => {
    if (failOn === op) throw new Error(`storage ${op} failed`);
  };
  const store: ExportStore = {
    async get(key) {
      fail('get');
      const body = files.get(key);
      if (!body) throw new Error(`NoSuchKey ${key}`);
      return body;
    },
    async put(key, body) {
      fail('put');
      files.set(key, Buffer.from(body));
    },
    async delete(keys) {
      fail('delete');
      keys.forEach((k) => files.delete(k));
    },
    sign: async (key, ttl) => `https://storage.test/${key}?ttl=${ttl}`,
  };
  return { store, files };
}

const parts = { [`staging/${REQ}/billing.json`]: '{"module":"billing"}', [`staging/${REQ}/content.json`]: '{"module":"content"}' };

/** `marked`: what the READY update finds. 'ready' it sets; 'done' another run set READY; 'failed' an overlapping expiry set FAILED; 'erasing' erasure started. */
function setup(options: { marked?: 'ready' | 'done' | 'erasing' | 'failed'; due?: unknown[] } = {}) {
  const marked = options.marked ?? 'ready';
  return fakeDb((text) => {
    if (text.includes("status = 'PROCESSING' and participants <@")) return [tracker];
    if (text.includes("set status = 'READY'")) return marked === 'ready' ? [{ expires_at: EXPIRES }] : [];
    // The live check: only a tracker another run set READY (and no erasure) keeps the archive.
    if (text.includes('select 1 from profile.dsr d where request_id')) return marked === 'done' && text.includes("status = 'READY'") ? [{ '?column?': 1 }] : [];
    if (text.includes('order by created_at limit 100')) return options.due ?? [];
    if (text.includes('from profile.users')) return [{ user_id: USER, display_name: 'Synthetic' }];
    return [];
  });
}

describe('assembleExports', () => {
  it('zips the parts with profile.json and a README, then sets READY for 7 days and emits user.export.ready in that transaction', async () => {
    const { db, calls } = setup();
    const { store, files } = memoryStore(parts);
    expect(await assembleExports({ db, exports: store, now: () => NOW })).toEqual({ assembled: 1, assembleFailed: 0 });

    const archive = unzip(files.get(archiveKey(REQ)) as Buffer);
    expect(Object.keys(archive)).toEqual(['README.txt', 'profile.json', 'billing.json', 'content.json']);
    expect(archive['billing.json']).toBe('{"module":"billing"}');
    expect(JSON.parse(archive['profile.json'] ?? '')).toMatchObject({ module: 'profile', user: { user_id: USER } });
    expect(archive['README.txt']).toMatch(/GDPR Art\. 15[\s\S]*GDPR art\. 15/);
    expect(calls.every((c) => c.actor.kind === 'system')).toBe(true);

    const select = calls.find((c) => c.text.includes('participants <@'));
    expect(select?.text).toContain("e.kind = 'erasure' and e.status in ('IN_PROGRESS', 'COMPLETED')");
    const mark = calls.find((c) => c.text.includes("set status = 'READY'"));
    expect(mark?.values).toEqual([REQ, NOW, 7]);
    expect(mark?.text).toContain("status = 'PROCESSING'");
    const outbox = calls.filter((c) => c.text.includes('.outbox'));
    expect(outbox).toHaveLength(1);
    const envelope = assertPublishable('profile', JSON.parse(String(outbox[0]?.values[3])));
    expect(envelope['detail-type']).toBe('user.export.ready');
    expect(envelope.data).toEqual({ exportRequestId: REQ, userId: USER, expiresAt: '2026-12-27T10:00:00Z' });
  });

  it('leaves the tracker PROCESSING when a part cannot be read, so the next run retries', async () => {
    const { db, calls } = setup();
    const { store, files } = memoryStore({ [`staging/${REQ}/billing.json`]: '{}' });
    const errors: string[] = [];
    expect(await assembleExports({ db, exports: store, now: () => NOW, onError: (id) => errors.push(id) })).toEqual({ assembled: 0, assembleFailed: 1 });
    expect(errors).toEqual([REQ]);
    expect(files.has(archiveKey(REQ))).toBe(false);
    expect(calls.some((c) => c.text.includes("set status = 'READY'") || c.text.includes('.outbox'))).toBe(false);
    // Moved to the back of the queue, so it cannot hold up the others.
    const bump = calls.find((c) => c.text.includes('set updated_at = now()'));
    expect(bump?.values).toEqual([REQ]);
    expect(bump?.text).toContain("status = 'PROCESSING'");
  });

  it('leaves the tracker PROCESSING when the archive cannot be written', async () => {
    const { db, calls } = setup();
    const { store } = memoryStore(parts, 'put');
    expect(await assembleExports({ db, exports: store, now: () => NOW })).toEqual({ assembled: 0, assembleFailed: 1 });
    expect(calls.some((c) => c.text.includes("set status = 'READY'"))).toBe(false);
  });

  it('keeps the archive when an overlapping run already set the tracker READY, and emits nothing more', async () => {
    const { db, calls } = setup({ marked: 'done' });
    const { store, files } = memoryStore(parts);
    expect(await assembleExports({ db, exports: store, now: () => NOW })).toEqual({ assembled: 0, assembleFailed: 0 });
    expect(files.has(archiveKey(REQ))).toBe(true);
    expect(calls.some((c) => c.text.includes('.outbox'))).toBe(false);
  });

  it('deletes the archive when an overlapping expiry marked the export FAILED meanwhile, so no zip is left behind', async () => {
    const { db, calls } = setup({ marked: 'failed' });
    const { store, files } = memoryStore(parts);
    expect(await assembleExports({ db, exports: store, now: () => NOW })).toEqual({ assembled: 0, assembleFailed: 0 });
    expect(files.has(archiveKey(REQ))).toBe(false);
    expect(calls.find((c) => c.text.includes('select 1 from profile.dsr d where request_id'))?.text).toContain("status = 'READY'");
    expect(calls.some((c) => c.text.includes('.outbox'))).toBe(false);
  });

  it('deletes the archive again when the user\'s erasure started meanwhile, and emits nothing', async () => {
    const { db, calls } = setup({ marked: 'erasing' });
    const { store, files } = memoryStore(parts);
    expect(await assembleExports({ db, exports: store, now: () => NOW })).toEqual({ assembled: 0, assembleFailed: 0 });
    expect(files.has(archiveKey(REQ))).toBe(false);
    expect(calls.some((c) => c.text.includes('.outbox'))).toBe(false);
  });

  it('starts no work after its deadline', async () => {
    const { db } = setup();
    const { store, files } = memoryStore(parts);
    expect(await assembleExports({ db, exports: store, now: () => NOW }, Date.now() - 1)).toEqual({ assembled: 0, assembleFailed: 0 });
    expect(files.has(archiveKey(REQ))).toBe(false);
  });
});

describe('expireExports', () => {
  it('deletes the parts and the archive of exports past expires_at, then marks them EXPIRED', async () => {
    const { db, calls } = setup({ due: [tracker] });
    const { store, files } = memoryStore({ ...parts, [archiveKey(REQ)]: 'zip', 'staging/OTHER/billing.json': '{}' });
    expect(await expireExports({ db, exports: store })).toEqual({ expired: 1, expireFailed: 0 });
    expect([...files.keys()]).toEqual(['staging/OTHER/billing.json']);
    const mark = calls.find((c) => c.text.includes("then 'EXPIRED' else 'FAILED'"));
    expect(mark?.values).toEqual([REQ, 'READY']);
  });

  it('deletes the parts of an export unfinished after 7 days and marks it FAILED', async () => {
    const stuck = { ...tracker, status: 'PROCESSING' };
    const { db, calls } = setup({ due: [stuck] });
    const { store, files } = memoryStore({ [`staging/${REQ}/billing.json`]: '{}' });
    expect(await expireExports({ db, exports: store })).toEqual({ expired: 1, expireFailed: 0 });
    expect(files.size).toBe(0);
    const select = calls.find((c) => c.text.includes('order by created_at limit 100'));
    expect(select?.text).toContain("status in ('PENDING', 'PROCESSING') and created_at < now() - make_interval(days => 7)");
    expect(calls.find((c) => c.text.includes("then 'EXPIRED' else 'FAILED'"))?.values).toEqual([REQ, 'PROCESSING']);
  });

  it('keeps the tracker READY when Storage fails, so the next run retries', async () => {
    const { db, calls } = setup({ due: [tracker] });
    const { store } = memoryStore({}, 'delete');
    const errors: unknown[] = [];
    expect(await expireExports({ db, exports: store, onError: (id, e) => errors.push([id, (e as Error).message]) })).toEqual({ expired: 0, expireFailed: 1 });
    expect(errors).toEqual([[REQ, 'storage delete failed']]);
    expect(calls.some((c) => c.text.includes("'EXPIRED'"))).toBe(false);
  });

  it('runs after assembly in the gdpr-exports job', async () => {
    const { db } = setup({ due: [tracker] });
    const { store } = memoryStore(parts);
    expect(await runExportJob({ db, exports: store, now: () => NOW })).toEqual({ assembled: 1, assembleFailed: 0, expired: 1, expireFailed: 0 });
  });
});

describe('s3ExportStore', () => {
  const env = { SUPABASE_S3_ENDPOINT: 'http://127.0.0.1:54321/storage/v1/s3', SUPABASE_S3_ACCESS_KEY_ID: 'k', SUPABASE_S3_SECRET_ACCESS_KEY: 's' };

  it('reads, writes and deletes in the private gdpr-exports bucket', async () => {
    const sent: unknown[] = [];
    const store = s3ExportStore(env, async (command) => {
      sent.push(command);
      return command instanceof GetObjectCommand ? { Body: { transformToByteArray: async () => new Uint8Array([1]) } } : {};
    });
    expect(await store.get('staging/x/billing.json')).toEqual(new Uint8Array([1]));
    await store.put('exports/x.zip', new Uint8Array([2]));
    await store.delete(['a', 'b']);
    expect(sent[0]).toBeInstanceOf(GetObjectCommand);
    expect((sent[1] as PutObjectCommand).input).toEqual({ Bucket: 'gdpr-exports', Key: 'exports/x.zip', Body: new Uint8Array([2]), ContentType: 'application/zip' });
    expect((sent[2] as DeleteObjectsCommand).input).toEqual({ Bucket: 'gdpr-exports', Delete: { Objects: [{ Key: 'a' }, { Key: 'b' }], Quiet: true } });
  });

  it('fails a delete that Storage reports as partly failed', async () => {
    const store = s3ExportStore(env, async () => ({ Errors: [{ Key: 'a' }] }));
    await expect(store.delete(['a'])).rejects.toThrow('delete failed for 1 objects');
  });

  it('presigns a GET of the archive for the given seconds', async () => {
    const url = new URL(await s3ExportStore(env).sign(archiveKey(REQ), 900));
    expect(url.pathname).toBe(`/storage/v1/s3/gdpr-exports/exports/qmath-export-${REQ}.zip`);
    expect(url.searchParams.get('X-Amz-Expires')).toBe('900');
  });

  it('opens its breaker after 5 failures in a row for 30 s, then tries Storage again', async () => {
    let t = 0;
    let calls = 0;
    const store = s3ExportStore(env, async () => {
      calls += 1;
      throw new Error('storage down');
    }, () => t);
    for (let i = 0; i < 5; i += 1) await expect(store.get('k')).rejects.toThrow('storage down');
    await expect(store.delete(['k'])).rejects.toThrow('breaker open');
    expect(calls).toBe(5);
    t = 30_000;
    await expect(store.get('k')).rejects.toThrow('storage down');
    expect(calls).toBe(6);
  });

  it('answers 503 DEPENDENCY_UNAVAILABLE when unconfigured', async () => {
    const store = s3ExportStore({});
    await expect(store.sign('k', 900)).rejects.toBeInstanceOf(ProblemError);
    await expect(store.get('k')).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
  });
});
