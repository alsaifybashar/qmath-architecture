import {
  eventSource,
  eventSourcesOf,
  isDetailType,
  parseEventDetail,
  SCHEMA_VERSION,
  TENANT_ID,
  type DetailType,
  type EventData,
  type EventMeta,
  type EventSource,
  type Module,
} from '@qmath/contracts/events';
import { ulid } from '@qmath/server';
import { moduleSchema, type Sql } from './sql.js';

/** events.md §1: routing fields plus `meta` and `data`, stored whole in the outbox and copied into each queue. */
export interface EventEnvelope<K extends DetailType = DetailType> {
  source: EventSource;
  'detail-type': K;
  meta: EventMeta;
  data: EventData<K>;
}

export interface EnvelopeContext {
  correlationId: string;
  causationId?: string;
  eventId?: string;
  occurredAt?: Date;
}

/** Thrown when an envelope breaks the contract. `issues` hold paths and messages only, never field values. */
export class EventContractError extends Error {
  override readonly name = 'EventContractError';
  constructor(
    message: string,
    readonly issues: readonly string[] = [],
  ) {
    super(message);
  }
}

const ENVELOPE_KEYS = ['data', 'detail-type', 'meta', 'source'];

export function buildEnvelope<K extends DetailType>(
  module: Module,
  detailType: K,
  data: EventData<K>,
  ctx: EnvelopeContext,
): EventEnvelope<K> {
  const meta: EventMeta = {
    eventId: ctx.eventId ?? ulid(),
    schemaVersion: SCHEMA_VERSION,
    occurredAt: (ctx.occurredAt ?? new Date()).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    correlationId: ctx.correlationId,
    producer: module,
    tenantId: TENANT_ID,
    ...(ctx.causationId === undefined ? {} : { causationId: ctx.causationId }),
  };
  return { source: eventSource(module), 'detail-type': detailType, meta, data };
}

/** Validates `envelope` as a publisher (strict) and returns it, or throws EventContractError. */
export function assertPublishable(module: Module, envelope: unknown): EventEnvelope {
  if (typeof envelope !== 'object' || envelope === null || Array.isArray(envelope)) {
    throw new EventContractError('envelope must be an object');
  }
  const e = envelope as Record<string, unknown>;
  const keys = Object.keys(e).sort();
  if (keys.join(',') !== ENVELOPE_KEYS.join(',')) {
    throw new EventContractError('envelope must have exactly source, detail-type, meta and data');
  }
  const detailType = e['detail-type'];
  if (typeof detailType !== 'string' || !isDetailType(detailType)) {
    throw new EventContractError('unknown detail-type');
  }
  const source = eventSource(module);
  if (e['source'] !== source) throw new EventContractError(`source must be ${source}`);
  if (!eventSourcesOf(detailType).includes(source)) {
    throw new EventContractError(`${module} does not publish ${detailType}`);
  }
  const parsed = parseEventDetail(detailType, { meta: e['meta'], data: e['data'] });
  if (!parsed.success) {
    throw new EventContractError(
      `invalid ${detailType} detail`,
      parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
    );
  }
  return { source, 'detail-type': detailType, meta: parsed.data.meta, data: parsed.data.data } as EventEnvelope;
}

/**
 * Inserts the event into `<module>.outbox` on `tx`. Call it inside the transaction that makes the state change, so
 * the event is published exactly when the change commits (ADR-0010). The database also rejects a detail-type the
 * module does not publish.
 */
export async function writeOutbox(tx: Sql, module: Module, envelope: EventEnvelope): Promise<string> {
  const valid = assertPublishable(module, envelope);
  await tx.query(
    `insert into ${moduleSchema(module)}.outbox (event_id, source, detail_type, envelope) values ($1, $2, $3, $4::jsonb)`,
    [valid.meta.eventId, valid.source, valid['detail-type'], JSON.stringify(valid)],
  );
  return valid.meta.eventId;
}
