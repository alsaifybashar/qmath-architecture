import { createHash, randomBytes } from 'node:crypto';
import type { Sql } from '@qmath/events';
import { ulid } from '@qmath/server';

/** 256-bit tokens, base64url without padding (README §5.7). */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
/** shortcut: the feed is capped like the item list; a student with more items sees the nearest ones. */
const FEED_CAP = 500;
/** Cache-Control for the public feed: shared caches keep it 15 min, keyed on the URI (api.md §3). */
export const ICAL_CACHE_CONTROL = 'public, s-maxage=900';

/** A new feed token. Shown to the student once; only its SHA-256 is stored. */
export const newFeedToken = (): string => randomBytes(32).toString('base64url');

export const hashFeedToken = (token: string): Buffer => createHash('sha256').update(token, 'utf8').digest();

/** Whether the student has a live feed. Runs as the student. */
export async function feedState(tx: Sql, userId: string): Promise<{ exists: boolean; createdAt?: string }> {
  const { rows } = await tx.query<{ created_at: Date | string }>(
    'select created_at from planner.ical_tokens where user_id = $1 and revoked_at is null',
    [userId],
  );
  const row = rows[0];
  return row ? { exists: true, createdAt: new Date(row.created_at).toISOString() } : { exists: false };
}

/** Revokes the live feed, if any. True when one was revoked. Runs as the student. */
export async function revokeFeed(tx: Sql, userId: string): Promise<boolean> {
  const { rows } = await tx.query('update planner.ical_tokens set revoked_at = now() where user_id = $1 and revoked_at is null returning 1', [
    userId,
  ]);
  return rows.length > 0;
}

/** Creates the student's feed, revoking any live one in the same transaction. Returns the token. Runs as the student. */
export async function rotateFeed(tx: Sql, ids: { userId: string; tenantId: string }, nowMs = Date.now()): Promise<string> {
  await revokeFeed(tx, ids.userId);
  const token = newFeedToken();
  await tx.query('insert into planner.ical_tokens (token_id, user_id, tenant_id, token_sha256) values ($1, $2, $3, $4)', [
    ulid(nowMs),
    ids.userId,
    ids.tenantId,
    hashFeedToken(token),
  ]);
  return token;
}

/**
 * The owner of a live feed token, or undefined for a malformed, unknown or revoked one (the caller answers 404 for all
 * three alike). Runs as the system actor: the public feed route has no student session.
 */
export async function feedOwner(tx: Sql, token: string): Promise<string | undefined> {
  if (!TOKEN.test(token)) return undefined;
  const { rows } = await tx.query<{ user_id: string }>(
    'select user_id from planner.ical_tokens where token_sha256 = $1 and revoked_at is null',
    [hashFeedToken(token)],
  );
  return rows[0]?.user_id;
}

export interface FeedItem {
  item_id: string;
  type: string;
  title: string;
  due_at: Date | string;
}

/** The items in the feed: the last 30 days and everything ahead, nearest first. Runs as the system actor. */
export async function feedItems(tx: Sql, userId: string): Promise<FeedItem[]> {
  const { rows } = await tx.query<FeedItem>(
    `select item_id, type, title, due_at from planner.items
      where user_id = $1 and due_at >= now() - interval '30 days' order by due_at, item_id limit $2`,
    [userId, FEED_CAP],
  );
  return rows;
}

const stamp = (value: Date | string | number) => new Date(value).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** RFC 5545 §3.3.11 TEXT escaping. */
const text = (value: string) => value.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\r?\n/g, '\\n');

/** RFC 5545 §3.1: lines longer than 75 octets are folded, never inside a UTF-8 sequence. */
function fold(line: string): string {
  const out: string[] = [];
  let current = '';
  let octets = 0;
  for (const ch of line) {
    const size = Buffer.byteLength(ch, 'utf8');
    const limit = out.length === 0 ? 75 : 74;
    if (octets + size > limit) {
      out.push(current);
      current = '';
      octets = 0;
    }
    current += ch;
    octets += size;
  }
  out.push(current);
  return out.join('\r\n ');
}

/** The `text/calendar` body: one VEVENT per item at its due time (RFC 5545). */
export function renderCalendar(items: readonly FeedItem[], nowMs: number): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Qmath//Planner//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:Qmath'];
  for (const item of items) {
    const start = stamp(item.due_at);
    lines.push(
      'BEGIN:VEVENT',
      `UID:${item.item_id}@planner.qmath`,
      `DTSTAMP:${stamp(nowMs)}`,
      `DTSTART:${start}`,
      `DTEND:${start}`,
      `SUMMARY:${text(item.title)}`,
      `CATEGORIES:${item.type}`,
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}
