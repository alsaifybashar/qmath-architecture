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
