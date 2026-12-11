import type { Database, Sql } from '../src/sql.js';

export interface FakeMessage {
  msg_id: string;
  read_ct: number;
  message: unknown;
  headers: unknown;
}

/** In-memory stand-in for one module's tables and queue. A transaction's writes apply only when it commits. */
export class FakeDb implements Database {
  readonly queries: Array<{ text: string; values: readonly unknown[] }> = [];
  processed = new Set<string>();
  tombstones = new Set<string>();
  archived: string[] = [];
  sent: Array<{ queue: string; message: unknown; headers: unknown }> = [];
  outbox: unknown[][] = [];

  constructor(public messages: FakeMessage[] = []) {}

  async query<R extends object>(text: string, values: readonly unknown[] = []): Promise<{ rows: R[] }> {
    this.queries.push({ text, values });
    if (/read_events\(/.test(text)) return { rows: this.messages.splice(0, Number(values[0])) as R[] };
    throw new Error(`unexpected query outside a transaction: ${text}`);
  }

  async transaction<T>(fn: (tx: Sql) => Promise<T>): Promise<T> {
    const pending: Array<() => void> = [];
    const processed = new Set(this.processed);
    const tx: Sql = {
      query: async <R extends object>(text: string, values: readonly unknown[] = []) => {
        this.queries.push({ text, values });
        const rows: object[] = [];
        if (text.includes('processed_events')) {
          const id = String(values[0]);
          if (!processed.has(id)) {
            processed.add(id);
            rows.push({ event_id: id });
            pending.push(() => this.processed.add(id));
          }
        } else if (text.includes('from "') && text.includes('.tombstones')) {
          if (this.tombstones.has(String(values[0]))) rows.push({ '?column?': 1 });
        } else if (text.startsWith('insert into') && text.includes('.tombstones')) {
          pending.push(() => this.tombstones.add(String(values[0])));
        } else if (text.includes('pgmq.archive')) {
          pending.push(() => this.archived.push(String(values[1])));
        } else if (text.includes('pgmq.send')) {
          pending.push(() => this.sent.push({ queue: String(values[0]), message: JSON.parse(String(values[1])), headers: JSON.parse(String(values[2])) }));
        } else if (text.includes('.outbox')) {
          pending.push(() => this.outbox.push([...values]));
        } else if (text.includes('erase_outbox')) {
          rows.push({ n: 2 });
        }
        return { rows: rows as R[] };
      },
    };
    const result = await fn(tx);
    for (const apply of pending) apply();
    return result;
  }
}
