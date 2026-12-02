import { z } from 'zod';
import { DETAIL_TYPES, eventCatalogue, type DetailType } from './catalogue.js';

export type EventJsonSchema = Record<string, unknown>;

/** JSON Schema (draft 2020-12) for the EventBridge `detail` of one detail-type. */
export function buildEventJsonSchema(detailType: DetailType): EventJsonSchema {
  const schema = z.toJSONSchema(eventCatalogue[detailType].detail, { target: 'draft-2020-12', io: 'input' });
  return { ...schema, title: detailType };
}

export const eventJsonSchemas = Object.fromEntries(
  DETAIL_TYPES.map((detailType) => [detailType, buildEventJsonSchema(detailType)]),
) as Readonly<Record<DetailType, EventJsonSchema>>;
