import { describe, expect, it } from 'vitest';
import { eventFixtures } from '@qmath/contracts/events';
import { signConsumerToken } from '@qmath/events';
import { ProblemError } from '@qmath/server';
import { fakeDb } from '../../fake-db.test-helper.js';
import { createExamsConsumer } from './consumer.js';

const SECRET = 'current-secret-for-tests-0123456789';
const NOW_MS = Date.UTC(2026, 11, 12, 10, 0, 0);

const message = (n: number) => ({
  msg_id: String(n),
  read_ct: 1,
  headers: null,
  message: {
    source: 'qmath.admin',
    'detail-type': 'config.deployed',
    meta: { ...eventFixtures['config.deployed'].meta, eventId: `01JF9B${String(n).padStart(2, '0')}K5M7Q9R2T4V6X8Y0A1` },
    data: eventFixtures['config.deployed'].data,
  },
});

function setup(batches: object[][]) {
  const queue = [...batches];
  const { db, calls } = fakeDb((text, values) => {
    if (text.includes('read_events(')) return queue.shift() ?? [];
    if (text.includes('processed_events')) return [{ event_id: values[0] }];
    return [];
  });
  const consumer = createExamsConsumer({
    db,
    secrets: () => ({ current: SECRET }),
    writeExportPart: async () => undefined,
    artifacts: { put: async () => undefined, get: async () => '{}', erase: async () => 0, available: () => true },
    content: { question: async () => undefined, template: async () => undefined },
    now: () => NOW_MS,
  });
  const request = (authorization?: string) =>
    new Request('https://example.test/api/internal/consumers/exams', { method: 'POST', ...(authorization ? { headers: { authorization } } : {}) });
  return { consumer, request, calls };
}

describe('POST /api/internal/consumers/exams', () => {
  it.each([
    ['no token', undefined],
    ['a token for another module', `Bearer ${signConsumerToken('content', SECRET, NOW_MS / 1000)}`],
  ])('rejects %s with 401 and reads nothing', async (_name, header) => {
    const { consumer, request, calls } = setup([]);
    await expect(consumer(request(header))).rejects.toBeInstanceOf(ProblemError);
    expect(calls).toEqual([]);
  });

  it('drains exams_events as the system actor and reports counts', async () => {
    const { consumer, request, calls } = setup([[message(1), message(2)]]);
    const result = await consumer(request(`Bearer ${signConsumerToken('exams', SECRET, NOW_MS / 1000)}`));
    expect(result.body).toMatchObject({ read: 2, handled: 2, failed: 0 });
    expect(calls.every((c) => c.actor.kind === 'system')).toBe(true);
    expect(calls.some((c) => c.text.includes('read_events('))).toBe(true);
  });
});
