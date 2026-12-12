import { z } from 'zod';

/** Request bodies from openapi/tutor.yaml, strict like the contract (`additionalProperties: false`). */
export const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const id = z.string().regex(ULID, 'must be a ULID');
const contextType = z.enum(['lesson', 'exercise', 'examReview']);
const locale = z.enum(['en', 'sv']);

export const conversationCreateSchema = z.strictObject({ contextType, contextId: id, locale });

export type ConversationCreate = z.infer<typeof conversationCreateSchema>;
