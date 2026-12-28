import { describe, expect, it } from 'vitest';
import { MODULE_EVENT_MATRIX, eventFixtures } from '@qmath/contracts/events';
import { EventContractError } from '@qmath/events';
import type { Sql } from '@qmath/events';
import { emitProfileEvent, type ProfileDetailType } from './producers.js';

const CTX = { correlationId: '01JF8Y3K5M7Q9R2T4V6X8Y0A1B', eventId: '01JF9A99K5M7Q9R2T4V6X8Y0A1' };

function recorder() {
  const rows: { text: string; values: readonly unknown[] }[] = [];
  const tx: Sql = {
    query: async <R extends object>(text: string, values: readonly unknown[] = []) => {
      rows.push({ text, values });
      return { rows: [] as R[] };
    },
  };
  return { tx, rows };
}

describe('emitProfileEvent', () => {
  it.each(MODULE_EVENT_MATRIX.profile.publishes as readonly ProfileDetailType[])('writes a contract-valid %s to profile.outbox', async (type) => {
    const { tx, rows } = recorder();
    const data = eventFixtures[type].data;
    expect(await emitProfileEvent(tx, type, data as never, CTX)).toBe(CTX.eventId);
    expect(rows[0]?.text).toContain('"profile".outbox');
    const [eventId, source, detailType, json] = rows[0]?.values ?? [];
    expect([eventId, source, detailType]).toEqual([CTX.eventId, 'qmath.profile', type]);
    expect(JSON.parse(String(json))).toMatchObject({ data, meta: { producer: 'profile', correlationId: CTX.correlationId } });
  });

  it('writes user.inactivity.warned, which is in the profile publish list', async () => {
    const { tx, rows } = recorder();
    expect(MODULE_EVENT_MATRIX.profile.publishes).toContain('user.inactivity.warned');
    await emitProfileEvent(tx, 'user.inactivity.warned', eventFixtures['user.inactivity.warned'].data, CTX);
    expect(rows[0]?.values[2]).toBe('user.inactivity.warned');
  });

  it('rejects data that breaks the contract and writes nothing', async () => {
    const { tx, rows } = recorder();
    const bad = { ...eventFixtures['user.created'].data, signUpMethod: 'fax' };
    await expect(emitProfileEvent(tx, 'user.created', bad as never, CTX)).rejects.toBeInstanceOf(EventContractError);
    expect(rows).toHaveLength(0);
  });
});
