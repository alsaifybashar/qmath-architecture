import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { Sql } from '@qmath/events';
import { feedItems, feedOwner, feedState, hashFeedToken, newFeedToken, renderCalendar, revokeFeed, rotateFeed } from './index.js';

const USER = '01JF9A00000000000000000001';

function fakeTx(respond: (text: string, values: readonly unknown[]) => unknown[] = () => []) {
  const calls: { text: string; values: readonly unknown[] }[] = [];
  const tx: Sql = {
    query: async <R extends object>(text: string, values: readonly unknown[] = []) => {
      calls.push({ text, values });
      return { rows: respond(text, values) as R[] };
    },
  };
  return { tx, calls };
}

describe('feed tokens', () => {
  it('are 256-bit base64url and differ each time', () => {
    const a = newFeedToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(a, 'base64url')).toHaveLength(32);
    expect(newFeedToken()).not.toBe(a);
  });

  it('are stored as their SHA-256 only', async () => {
    const { tx, calls } = fakeTx();
    const token = await rotateFeed(tx, { userId: USER, tenantId: 'b2c' });
    const insert = calls.find((c) => c.text.startsWith('insert'));
    expect(insert?.values).not.toContain(token);
    expect(insert?.values[3]).toEqual(createHash('sha256').update(token).digest());
  });

  it('rotation revokes the live token before inserting the new one', async () => {
    const { tx, calls } = fakeTx();
    await rotateFeed(tx, { userId: USER, tenantId: 'b2c' });
    expect(calls.map((c) => c.text.split(' ')[0])).toEqual(['update', 'insert']);
    expect(calls[0]?.text).toContain('revoked_at is null');
  });
});

describe('feedOwner', () => {
  it('finds a live token by its hash', async () => {
    const token = newFeedToken();
    const { tx, calls } = fakeTx(() => [{ user_id: USER }]);
    expect(await feedOwner(tx, token)).toBe(USER);
    expect(calls[0]?.values).toEqual([hashFeedToken(token)]);
    expect(calls[0]?.text).toContain('revoked_at is null');
  });

  it('answers undefined for an unknown or revoked token', async () => {
    const { tx } = fakeTx(() => []);
    expect(await feedOwner(tx, newFeedToken())).toBeUndefined();
  });

  it('never queries for a malformed token', async () => {
    const { tx, calls } = fakeTx(() => [{ user_id: USER }]);
    for (const bad of ['', 'short', `${newFeedToken()}x`, 'a'.repeat(42) + '/']) expect(await feedOwner(tx, bad)).toBeUndefined();
    expect(calls).toHaveLength(0);
  });
});

describe('feed state', () => {
  it('reports the live feed without the token', async () => {
    const { tx } = fakeTx(() => [{ created_at: new Date('2026-12-01T10:00:00Z') }]);
    expect(await feedState(tx, USER)).toEqual({ exists: true, createdAt: '2026-12-01T10:00:00.000Z' });
  });

  it('reports no feed', async () => {
    expect(await feedState(fakeTx().tx, USER)).toEqual({ exists: false });
  });

  it('revoke is idempotent', async () => {
    expect(await revokeFeed(fakeTx(() => [{}]).tx, USER)).toBe(true);
    expect(await revokeFeed(fakeTx(() => []).tx, USER)).toBe(false);
  });

  it('feed items are scoped to the owner and capped', async () => {
    const { tx, calls } = fakeTx();
    await feedItems(tx, USER);
    expect(calls[0]?.values).toEqual([USER, 500]);
  });
});

describe('renderCalendar', () => {
  const now = Date.parse('2026-12-12T10:00:00Z');

  it('renders an RFC 5545 calendar with CRLF line endings', () => {
    const body = renderCalendar([{ item_id: '01JF9A00000000000000000002', type: 'examDate', title: 'Tenta', due_at: '2026-12-20T08:30:00Z' }], now);
    expect(body.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true);
    expect(body.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(body).toContain('\r\nUID:01JF9A00000000000000000002@planner.qmath\r\n');
    expect(body).toContain('\r\nDTSTART:20261220T083000Z\r\n');
    expect(body).toContain('\r\nDTSTAMP:20261212T100000Z\r\n');
    expect(body).toContain('\r\nSUMMARY:Tenta\r\n');
    expect(body.replace(/\r\n/g, '')).not.toContain('\n');
  });

  it('escapes text so a title cannot inject properties', () => {
    const body = renderCalendar([{ item_id: 'X', type: 'task', title: 'a;b,c\\d\nEND:VCALENDAR', due_at: '2026-12-20T08:30:00Z' }], now);
    expect(body).toContain('SUMMARY:a\\;b\\,c\\\\d\\nEND:VCALENDAR');
    expect(body.match(/^END:VCALENDAR/gm)).toHaveLength(1);
  });

  it('folds long lines at 75 octets without splitting a character', () => {
    const body = renderCalendar([{ item_id: 'X', type: 'task', title: 'ö'.repeat(120), due_at: '2026-12-20T08:30:00Z' }], now);
    for (const line of body.split('\r\n')) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
    const summary = body.split('\r\n').filter((l, i, all) => l.startsWith('SUMMARY') || (l.startsWith(' ') && all[i - 1] !== undefined));
    expect(summary.map((l, i) => (i === 0 ? l : l.slice(1))).join('')).toBe(`SUMMARY:${'ö'.repeat(120)}`);
  });

  it('renders an empty calendar', () => {
    expect(renderCalendar([], now)).not.toContain('VEVENT');
  });
});
