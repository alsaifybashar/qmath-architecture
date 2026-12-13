import { buildEnvelope, writeOutbox } from '@qmath/events';
import type { EnvelopeContext, Sql } from '@qmath/events';
import type { EventData } from '@qmath/contracts/events';

const MODULE = 'analytics' as const;

/** Analytics publishes only its GDPR parts (events.md §5). Write on the transaction of the change the event reports (ADR-0010). */
export const emitErasureCompleted = (tx: Sql, data: Omit<EventData<'gdpr.erasure.completed'>, 'module'>, ctx: EnvelopeContext) =>
  writeOutbox(tx, MODULE, buildEnvelope(MODULE, 'gdpr.erasure.completed', { ...data, module: MODULE }, ctx));

export const emitExportPartReady = (tx: Sql, data: Omit<EventData<'gdpr.export.part.ready'>, 'module'>, ctx: EnvelopeContext) =>
  writeOutbox(tx, MODULE, buildEnvelope(MODULE, 'gdpr.export.part.ready', { ...data, module: MODULE }, ctx));
