import { z } from 'zod';
import { relax } from '../events/consumer.js';

/** Wire-format constants from api.md §5. */
export const PING_INTERVAL_MS = 15_000;
export const CLIENT_IDLE_ABORT_MS = 45_000;
export const QUESTION_MAX_CHARS = 4_000;

export const STREAM_CONTENT_TYPE = 'text/event-stream; charset=utf-8';
export const STREAM_RESPONSE_HEADERS = {
  'Content-Type': STREAM_CONTENT_TYPE,
  'Cache-Control': 'no-store',
  'X-Accel-Buffering': 'no',
} as const;

const id = z.string().min(1).max(64);
const count = z.int().nonnegative();

export const messageContext = z.strictObject({
  contextType: z.enum(['lesson', 'exercise', 'examReview']),
  contextId: id,
  lessonVersion: z.int().positive().optional(),
  sectionId: z.string().optional(),
  exerciseId: z.string().nullable().optional(),
});
export type MessageContext = z.infer<typeof messageContext>;

/** Request body of `POST /api/tutor/v1/conversations/{conversationId}/messages`. */
export const messageRequest = z.strictObject({
  question: z.string().min(1).max(QUESTION_MAX_CHARS),
  context: messageContext,
  locale: z.enum(['en', 'sv']),
  mode: z.enum(['normal', 'deep']),
});
export type MessageRequest = z.infer<typeof messageRequest>;

export const tutorRoutes = ['R1', 'R2', 'R3', 'OFFTOPIC', 'REFUSED'] as const;
export const degradedReasons = ['cap85', 'cap95', 'pool85', 'pool100', 'userSoftCap', 'fallback', 'breaker'] as const;
export const finishReasons = ['end_turn', 'max_tokens'] as const;
export const streamErrorCodes = ['MODEL_TIMEOUT', 'MODEL_ERROR', 'INTERNAL'] as const;

export const metaData = z.strictObject({
  messageId: id,
  route: z.enum(tutorRoutes),
  model: z.string().min(1),
  promptVersion: z.string().min(1),
  degraded: z.boolean(),
  degradedReason: z.enum(degradedReasons).nullable(),
});
export type MetaData = z.infer<typeof metaData>;

export const deltaData = z.strictObject({
  text: z.string(),
});
export type DeltaData = z.infer<typeof deltaData>;

export const usage = z.strictObject({
  inputTokens: count,
  outputTokens: count,
  cacheReadTokens: count.optional(),
});
export type Usage = z.infer<typeof usage>;

export const quotaRemaining = z.strictObject({
  daily: count,
  monthly: count,
  deepDaily: count,
});
export type QuotaRemaining = z.infer<typeof quotaRemaining>;

export const doneData = z.strictObject({
  messageId: id,
  finishReason: z.enum(finishReasons),
  usage,
  quotaRemaining,
});
export type DoneData = z.infer<typeof doneData>;

export const errorData = z.strictObject({
  code: z.enum(streamErrorCodes),
  retryable: z.boolean(),
  message: z.strictObject({ en: z.string().min(1), sv: z.string().min(1) }),
});
export type ErrorData = z.infer<typeof errorData>;

export const dataSchemas = {
  meta: metaData,
  delta: deltaData,
  done: doneData,
  error: errorData,
} as const;

export type DataEventName = keyof typeof dataSchemas;

/**
 * What clients decode with: the same frames, but unknown keys are dropped instead of rejected, so a field the server
 * adds later (non-breaking under api.md §2.6) does not break older clients. `encodeFrame` keeps the strict schemas.
 */
export const decoderDataSchemas = {
  meta: relax(metaData),
  delta: relax(deltaData),
  done: relax(doneData),
  error: relax(errorData),
} satisfies Record<DataEventName, z.ZodType>;
export const dataEventNames = Object.keys(dataSchemas) as DataEventName[];

export type MetaFrame = { event: 'meta'; data: MetaData };
export type DeltaFrame = { event: 'delta'; data: DeltaData };
export type DoneFrame = { event: 'done'; data: DoneData };
export type ErrorFrame = { event: 'error'; data: ErrorData };
/** The `: ping` SSE comment sent every 15 s when no other frame is due. */
export type PingFrame = { event: 'ping' };

export type StreamFrame = MetaFrame | DeltaFrame | DoneFrame | ErrorFrame | PingFrame;

export const streamFrame = z.discriminatedUnion('event', [
  z.strictObject({ event: z.literal('meta'), data: metaData }),
  z.strictObject({ event: z.literal('delta'), data: deltaData }),
  z.strictObject({ event: z.literal('done'), data: doneData }),
  z.strictObject({ event: z.literal('error'), data: errorData }),
  z.strictObject({ event: z.literal('ping') }),
]);

export function isTerminalFrame(frame: StreamFrame): frame is DoneFrame | ErrorFrame {
  return frame.event === 'done' || frame.event === 'error';
}

export class TutorStreamProtocolError extends Error {
  override readonly name = 'TutorStreamProtocolError';
}
