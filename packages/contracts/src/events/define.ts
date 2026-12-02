import type { z } from 'zod';
import { consumerDetailSchema } from './consumer.js';
import { eventDetailSchema } from './envelope.js';
import type { EventSourceModule } from './modules.js';

export interface EventSpec {
  /** Modules allowed to publish this detail-type (`qmath.<module>`). */
  readonly sources: readonly EventSourceModule[];
  readonly data: z.ZodType;
}

export interface EventDefinition<K extends string, D extends z.ZodType> {
  readonly detailType: K;
  readonly sources: readonly EventSourceModule[];
  readonly data: D;
  /** Strict schema for publishers and JSON Schema export. */
  readonly detail: ReturnType<typeof eventDetailSchema<D>>;
  /** Tolerant schema for consumers: accepts newer `schemaVersion`s and strips unknown fields. */
  readonly consumerDetail: ReturnType<typeof consumerDetailSchema<D>>;
}

export type EventDefinitions<T extends Record<string, EventSpec>> = {
  readonly [K in keyof T & string]: EventDefinition<K, T[K]['data']>;
};

export function defineEvents<const T extends Record<string, EventSpec>>(specs: T): EventDefinitions<T> {
  const entries = Object.entries(specs).map(([detailType, spec]) => [
    detailType,
    {
      detailType,
      sources: spec.sources,
      data: spec.data,
      detail: eventDetailSchema(spec.data),
      consumerDetail: consumerDetailSchema(spec.data),
    },
  ]);
  return Object.fromEntries(entries) as unknown as EventDefinitions<T>;
}
