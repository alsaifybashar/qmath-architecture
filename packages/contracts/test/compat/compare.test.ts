/* eslint-disable @typescript-eslint/no-explicit-any -- tests edit untyped JSON documents */
import { describe, expect, it } from 'vitest';
import { compareSnapshots, knownModules } from '../../scripts/compat/compare.js';
import { loadSnapshot } from '../../scripts/compat/snapshot.js';
import { apiDoc, clone, eventSchema, kinds, operation, snapshot } from './helpers.js';

const base = () =>
  snapshot({
    events: {
      'order.placed': eventSchema({ properties: { orderId: { type: 'string' }, total: { type: 'integer' } }, required: ['orderId', 'total'] }),
      'order.shipped': eventSchema({ properties: { orderId: { type: 'string' } }, required: ['orderId'] }),
      'invoice.sent': eventSchema({ properties: { invoiceId: { type: 'string' } }, required: ['invoiceId'] }),
    },
    matrix: {
      orders: { publishes: ['order.placed', 'order.shipped'], consumes: [] },
      billing: { publishes: ['invoice.sent'], consumes: ['order.placed'] },
      mail: { publishes: [], consumes: ['order.shipped'] },
    },
    openapi: {
      'orders.yaml': apiDoc('orders', { '/v1/orders': { get: operation() } }),
      'billing.yaml': apiDoc('billing', { '/v1/invoices': { get: operation() } }),
    },
  });

const mutated = (mutate: (s: ReturnType<typeof base>) => void) => {
  const head = clone(base()) as Record<string, any>;
  mutate(head as ReturnType<typeof base>);
  return head as ReturnType<typeof base>;
};

describe('event compatibility', () => {
  const eventData = (s: ReturnType<typeof base>, type: string) => (s.events[type] as any).properties.data;

  it('rejects removed detail-types, removed fields, new required fields, optional fields and type changes', () => {
    const head = mutated((s) => {
      delete (s.events as Record<string, unknown>)['order.shipped'];
      delete eventData(s, 'order.placed').properties.total;
      eventData(s, 'order.placed').properties.currency = { type: 'string' };
      eventData(s, 'order.placed').required = ['currency'];
      eventData(s, 'invoice.sent').properties.invoiceId = { type: 'integer' };
    });
    expect(new Set(kinds(compareSnapshots(base(), head)))).toEqual(
      new Set(['event-removed', 'property-removed', 'required-property-added', 'property-now-optional', 'type-changed']),
    );
  });

  it('rejects an enum value added to an event, since consumers validate enums strictly', () => {
    const before = base();
    (before.events['order.placed'] as any).properties.data.properties.kind = { type: 'string', enum: ['a'] };
    const head = clone(before) as typeof before;
    (head.events['order.placed'] as any).properties.data.properties.kind.enum.push('b');
    expect(kinds(compareSnapshots(before, head))).toEqual(['enum-value-added']);
  });

  it('rejects removing a deprecated event field: the pre-launch rule covers routes only', () => {
    const before = base();
    (before.events['order.placed'] as any).properties.data.properties.total.deprecated = true;
    const head = clone(before) as typeof before;
    delete (head.events['order.placed'] as any).properties.data.properties.total;
    expect(kinds(compareSnapshots(before, head))).toContain('property-removed');
  });

  it('rejects a detail-type that loses its last publisher while it still has consumers', () => {
    const head = mutated((s) => {
      (s.matrix as any).orders.publishes = ['order.shipped'];
    });
    expect(kinds(compareSnapshots(base(), head))).toEqual(['publisher-removed']);
  });

  it('accepts new detail-types, new optional fields and a schemaVersion bump', () => {
    const head = mutated((s) => {
      (s.events as Record<string, unknown>)['order.cancelled'] = eventSchema({});
      eventData(s, 'order.placed').properties.coupon = { type: 'string' };
      (s.events['order.placed'] as any).properties.meta.properties.schemaVersion.const = 2;
    });
    expect(compareSnapshots(base(), head)).toEqual([]);
  });
});

describe('--module', () => {
  const broken = mutated((s) => {
    delete (s.events as Record<string, unknown>)['order.shipped'];
    delete (s.openapi['billing.yaml'] as any).paths['/v1/invoices'];
  });

  it('reports only the OpenAPI document and event types of the chosen module', () => {
    expect(kinds(compareSnapshots(base(), broken, 'billing'))).toEqual(['operation-removed']);
    expect(kinds(compareSnapshots(base(), broken, 'orders'))).toEqual(['event-removed']);
  });

  it('covers event types the module consumes as well as the ones it publishes', () => {
    expect(kinds(compareSnapshots(base(), broken, 'mail'))).toEqual(['event-removed']);
  });

  it('ignores breaking changes in other modules', () => {
    const head = mutated((s) => {
      delete (s.events as Record<string, unknown>)['invoice.sent'];
    });
    expect(compareSnapshots(base(), head, 'orders')).toEqual([]);
    expect(compareSnapshots(base(), head, 'billing')).not.toEqual([]);
  });

  it('rejects a module that does not exist', () => {
    expect(() => compareSnapshots(base(), base(), 'nope')).toThrow(/unknown module "nope"/);
  });
});

describe('the real contracts', () => {
  it('load completely and are compatible with themselves, module by module', async () => {
    const dir = new URL('../..', import.meta.url).pathname;
    const real = await loadSnapshot(dir);
    expect(Object.keys(real.events).length).toBeGreaterThan(40);
    expect(Object.keys(real.openapi)).toContain('shared.yaml');
    expect(compareSnapshots(real, real)).toEqual([]);
    for (const module of knownModules(real)) expect(compareSnapshots(real, real, module), module).toEqual([]);
  }, 60_000);
});

describe('contract review follow-ups', () => {
  const data = (s: ReturnType<typeof base>, type: string) => (s.events[type] as any).properties.data;
  const version = (s: ReturnType<typeof base>, type: string, v: number) => {
    (s.events[type] as any).properties.meta.properties.schemaVersion.const = v;
  };

  it('requires a schemaVersion bump for an additive event change (events.md §1)', () => {
    const unbumped = mutated((s) => {
      data(s, 'order.placed').properties.note = { type: 'string' };
    });
    expect(kinds(compareSnapshots(base(), unbumped))).toEqual(['schema-version-not-bumped']);
    const bumped = mutated((s) => {
      data(s, 'order.placed').properties.note = { type: 'string' };
      version(s, 'order.placed', 2);
    });
    expect(compareSnapshots(base(), bumped)).toEqual([]);
  });

  it('allows retiring a detail-type once its .v2 exists and nobody consumes it', () => {
    const withV2 = mutated((s) => {
      (s.events as Record<string, unknown>)['order.shipped.v2'] = clone(s.events['order.shipped']);
      (s.matrix as any).orders.publishes.push('order.shipped.v2');
      (s.matrix as any).mail.consumes.push('order.shipped.v2');
    });
    const retired = clone(withV2) as Record<string, any>;
    delete retired['events']['order.shipped'];
    retired['matrix']['mail'].consumes = ['order.shipped.v2'];
    retired['matrix']['orders'].publishes = ['order.placed', 'order.shipped.v2'];
    expect(compareSnapshots(withV2, retired as typeof withV2)).toEqual([]);

    const stillConsumed = clone(retired);
    stillConsumed['matrix']['mail'].consumes = ['order.shipped', 'order.shipped.v2'];
    expect(kinds(compareSnapshots(withV2, stillConsumed as typeof withV2))).toContain('event-removed');
    expect(kinds(compareSnapshots(base(), retired as typeof withV2))).toContain('event-removed');
  });

  it('allows removing a /v1 route once its /v2 is served', () => {
    const withV2 = mutated((s) => {
      (s.openapi['orders.yaml'] as any).paths['/v2/orders'] = { get: operation() };
    });
    const retired = clone(withV2) as Record<string, any>;
    delete retired['openapi']['orders.yaml'].paths['/v1/orders'];
    expect(compareSnapshots(withV2, retired as typeof withV2)).toEqual([]);
    expect(kinds(compareSnapshots(base(), retired as typeof withV2))).toContain('operation-removed');
  });

  it.each([
    ['student', 'student+tier', true],
    ['student', 'student (auth_time ≤ 5 min)', true],
    ['admin:any', 'admin:admin-support', true],
    ['admin:admin-support', 'admin:admin-support+stepup', true],
    ['admin:grader or admin:admin-support', 'admin:grader', true],
    ['public', 'student', true],
    ['ical-token, cacheable 15 min', 'student', true],
    ['student+tier', 'student', false],
    ['admin:admin-support', 'admin:any', false],
    ['admin:admin-super+stepup', 'admin:admin-super', false],
    ['student, Idempotency-Key', 'student', false],
    ['student', 'public', false],
  ])('x-qmath-auth "%s" -> "%s" is tightened: %s', (from, to, tightened) => {
    const at = (auth: string) =>
      mutated((s) => {
        (s.openapi['orders.yaml'] as any).paths['/v1/orders'].get['x-qmath-auth'] = auth;
      });
    expect(kinds(compareSnapshots(at(from), at(to))).includes('auth-tightened')).toBe(tightened);
  });
});
