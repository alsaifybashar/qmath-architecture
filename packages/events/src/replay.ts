import type { Module } from '@qmath/contracts/events';
import type { Sql } from './sql.js';

/** Header set on replayed messages; consumers skip external side effects for them (events.md §2). */
export const REPLAY_HEADER = 'replay-name';

export function replayNameOf(headers: unknown): string | null {
  if (typeof headers !== 'object' || headers === null) return null;
  const value = (headers as Record<string, unknown>)[REPLAY_HEADER];
  return typeof value === 'string' && value !== '' ? value : null;
}

export interface ReplayRequest {
  module: Module;
  queues: readonly string[];
  from: Date;
  to: Date;
  name: string;
}

/**
 * Re-enqueues `module`'s outbox rows created in [from, to) to the given subscriber queues with the replay header
 * (RB-07). `platform.replay_outbox` is not granted to module roles: run this only from the operations connection.
 */
export async function replayOutbox(sql: Sql, req: ReplayRequest): Promise<number> {
  if (req.name.trim() === '') throw new Error('a replay needs a name');
  if (req.queues.length === 0) throw new Error('a replay needs at least one queue');
  const { rows } = await sql.query<{ n: number }>('select platform.replay_outbox($1, $2::text[], $3, $4, $5) as n', [
    req.module,
    req.queues,
    req.from.toISOString(),
    req.to.toISOString(),
    req.name,
  ]);
  return Number(rows[0]?.n ?? 0);
}
