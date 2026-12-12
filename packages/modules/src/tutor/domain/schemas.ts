import { z } from 'zod';

/** Request bodies from openapi/tutor.yaml, strict like the contract (`additionalProperties: false`). */
export const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const id = z.string().regex(ULID, 'must be a ULID');
const contextType = z.enum(['lesson', 'exercise', 'examReview']);
const locale = z.enum(['en', 'sv']);

export const conversationCreateSchema = z.strictObject({ contextType, contextId: id, locale });

export const messageRequestSchema = z.strictObject({
  question: z.string().min(1).max(4000),
  context: z.strictObject({
    contextType,
    contextId: id,
    lessonVersion: z.number().int().min(1).optional(),
    sectionId: z.string().max(64).optional(),
    exerciseId: id.nullable().optional(),
  }),
  locale,
  mode: z.enum(['normal', 'deep']),
});

// reasonCode travels on tutor.feedback.given, whose `code` primitive is stricter than the API's maxLength 64.
export const feedbackSchema = z.strictObject({
  rating: z.enum(['helpful', 'not_helpful']),
  reasonCode: z.string().regex(/^[A-Za-z][A-Za-z0-9_.:+-]{0,63}$/).optional(),
});

export type ConversationCreate = z.infer<typeof conversationCreateSchema>;
export type MessageRequest = z.infer<typeof messageRequestSchema>;
export type Feedback = z.infer<typeof feedbackSchema>;
