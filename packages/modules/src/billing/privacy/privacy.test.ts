import type { Sql } from '@qmath/events';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { billingPrivacy } from './index.js';

const ulid = (tag: string) => `01JTESTB${tag}`.padEnd(26, '0');
const USER = ulid('P1');

function recorder(respond: (text: string) => object[] = () => []) {
  const calls: { text: string; values: readonly unknown[] }[] = [];
  const tx: Sql = {
    query: async <R extends object>(text: string, values: readonly unknown[] = []) => {
      calls.push({ text, values });
      return { rows: respond(text) as R[] };
    },
  };
  return { tx, calls };
}

describe('billingPrivacy.export', () => {
  it('returns every billing row class, reading only the user', async () => {
    const { tx, calls } = recorder((text) => {
      if (text.includes('billing.customers')) return [{ stripe_customer_id: 'cus_1' }];
      if (text.includes('billing.subscriptions')) return [{ stripe_subscription_id: 'sub_1' }];
      if (text.includes('billing.invoices')) return [{ stripe_invoice_id: 'in_1' }, { stripe_invoice_id: 'in_2' }];
      if (text.includes('billing.complimentary_grants')) return [{ until: 'u' }];
      if (text.includes('billing.idempotency_keys')) return [{ scoped_key: `${USER}#k` }];
      return [];
    });
    expect(await billingPrivacy.export(tx, USER)).toEqual({
      module: 'billing',
      customer: { stripe_customer_id: 'cus_1' },
      subscriptions: [{ stripe_subscription_id: 'sub_1' }],
      invoices: [{ stripe_invoice_id: 'in_1' }, { stripe_invoice_id: 'in_2' }],
      complimentaryGrants: [{ until: 'u' }],
      idempotencyKeys: [{ scoped_key: `${USER}#k` }],
    });
    expect(calls).toHaveLength(5);
    for (const c of calls) {
      expect(c.values).toEqual([USER]);
      expect(c.text).toMatch(/where user_id = \$1/);
      expect(c.text).not.toMatch(/select \*/);
    }
  });

  it('returns empty classes for a user with no billing rows', async () => {
    expect(await billingPrivacy.export(recorder().tx, USER)).toEqual({
      module: 'billing', customer: null, subscriptions: [], invoices: [], complimentaryGrants: [], idempotencyKeys: [],
    });
  });
});

describe('billingPrivacy.erase', () => {
  it('deletes the user rows and only minimises invoices', async () => {
    const { tx, calls } = recorder(() => [{ n: 1 }]);
    const { deletedCounts } = await billingPrivacy.erase(tx, USER);
    expect(deletedCounts).toEqual({ subscriptions: 1, customers: 1, invoices_minimised: 1, complimentary_grants: 1, erasure_cancellations: 1, idempotency_keys: 1 });
    for (const c of calls) expect(c.values).toEqual([USER]);
    expect(calls.find((c) => c.text.includes('billing.invoices'))?.text).toContain('update billing.invoices set user_id = null');
    expect(calls.some((c) => /delete from "?billing"?\.invoices/.test(c.text))).toBe(false);
  });

  it('propagates a database failure so the message is retried', async () => {
    const tx: Sql = { query: async () => Promise.reject(new Error('db down')) };
    await expect(billingPrivacy.erase(tx, USER)).rejects.toThrow('db down');
  });
});

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];

describe.skipIf(url === undefined)('billingPrivacy against Postgres as qm_billing', () => {
  const seed = async (client: pg.Client, user: string, n: string) => {
    await client.query(`insert into billing.customers (customer_id, user_id, stripe_customer_id) values ($2, $1, 'cus_test' || $3)`,
      [user, ulid(`C${n}`), n]);
    await client.query(`insert into billing.subscriptions (subscription_id, user_id, stripe_subscription_id, tier, status, stripe_event_created)
      values ($2, $1, 'sub_test' || $3, 'premium', 'active', now())`, [user, ulid(`S${n}`), n]);
    await client.query(`insert into billing.invoices (invoice_id, user_id, customer_ref, stripe_invoice_id, status, amount_minor, currency, issued_at)
      values ($2, $1, $3, 'in_test' || $4, 'paid', 9900, 'sek', now())`,
      [user, ulid(`N${n}`), ulid(`C${n}`), n]);
    await client.query(`insert into billing.complimentary_grants (grant_id, user_id, until, granted_by) values ($2, $1, now() + interval '1 day', $3)`,
      [user, ulid(`G${n}`), ulid('ADM')]);
    await client.query(`insert into billing.erasure_cancellations (user_id, erasure_request_id) values ($1, 'req-' || $2)`, [user, n]);
    await client.query(`insert into billing.idempotency_keys (scoped_key, user_id, status, body_hash, expires_at)
      values ($1 || '#k', $1, 'completed', repeat('a', 64), now() + interval '1 day')`, [user]);
  };

  it('exports every row class, then erases until no billing table names the user, idempotently', async () => {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    const tx: Sql = { query: async (text, values) => client.query(text, values as unknown[]) as never };
    try {
      await client.query('begin');
      await seed(client, USER, '1');
      await client.query('set local role qm_billing');
      await client.query("select set_config('qm.actor', 'system', true)");

      const exported = await billingPrivacy.export(tx, USER);
      for (const [key, value] of Object.entries(exported)) {
        if (key !== 'module') expect(Array.isArray(value) ? value.length : value, key).toBeTruthy();
      }

      const first = await billingPrivacy.erase(tx, USER);
      expect(first.deletedCounts).toEqual({ subscriptions: 1, customers: 1, invoices_minimised: 1, complimentary_grants: 1, erasure_cancellations: 1, idempotency_keys: 1 });
      const second = await billingPrivacy.erase(tx, USER);
      expect(Object.values(second.deletedCounts).every((n) => n === 0)).toBe(true);

      await client.query('reset role');
      const { rows: tables } = await client.query<{ t: string }>(
        `select table_name as t from information_schema.columns
          where table_schema = 'billing' and column_name = 'user_id' and table_name not in ('outbox', 'tombstones')`,
      );
      for (const { t } of tables) {
        const { rows } = await client.query<{ n: number }>(`select count(*)::int as n from billing.${t} where user_id = $1`, [USER]);
        expect(rows[0]?.n, t).toBe(0);
      }
      const { rows: kept } = await client.query(`select 1 from billing.invoices where stripe_invoice_id = 'in_test1' and user_id is null`);
      expect(kept).toHaveLength(1);
    } finally {
      await client.query('rollback');
      await client.end();
    }
  });

  it('the retention purge drops expired rows and whatever a tombstoned user still has', async () => {
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    const gone = ulid('P2');
    try {
      await client.query('begin');
      await seed(client, gone, '2');
      await client.query(`insert into billing.tombstones (user_id) values ($1)`, [gone]);
      await client.query(`insert into billing.stripe_events (stripe_event_id, event_type, created_at, expires_at)
        values ('evt_testexpired', 'invoice.paid', now() - interval '31 days', now() - interval '1 day')`);
      await client.query(`update billing.invoices set expires_at = now() - interval '1 second', created_at = now() - interval '8 years'
        where stripe_invoice_id = 'in_test2'`);
      await client.query('select billing.purge_retention()');

      const left = async (sql: string, values: unknown[] = []) => (await client.query<{ n: number }>(sql, values)).rows[0]?.n;
      expect(await left('select count(*)::int as n from billing.customers where user_id = $1', [gone])).toBe(0);
      expect(await left('select count(*)::int as n from billing.subscriptions where user_id = $1', [gone])).toBe(0);
      expect(await left('select count(*)::int as n from billing.complimentary_grants where user_id = $1', [gone])).toBe(0);
      expect(await left(`select count(*)::int as n from billing.invoices where stripe_invoice_id = 'in_test2'`)).toBe(0);
      expect(await left(`select count(*)::int as n from billing.stripe_events where stripe_event_id = 'evt_testexpired'`)).toBe(0);
    } finally {
      await client.query('rollback');
      await client.end();
    }
  });
});
