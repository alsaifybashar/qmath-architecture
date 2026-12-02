import { z } from 'zod';
import { defineEvents } from '../define.js';
import {
  amount,
  code,
  count,
  month,
  opaqueId,
  positiveCount,
  tier,
  timestamp,
  topicIds,
  unitInterval,
  userId,
  versionTag,
  s3Key,
} from '../primitives.js';

const MAX_ITEMS = 100;

export const tutorEvents = defineEvents({
  'ai.grading.completed': {
    sources: ['tutor'],
    data: z.strictObject({
      requestId: opaqueId,
      attemptId: opaqueId,
      status: z.enum(['COMPLETED', 'NEEDS_REVIEW', 'QUOTA_EXCEEDED', 'PENDING_AI', 'FAILED']),
      items: z
        .array(
          z.strictObject({
            questionId: opaqueId,
            score: amount,
            maxScore: amount,
            provisional: z.boolean(),
            confidence: unitInterval,
            feedbackS3Key: s3Key,
          }),
        )
        .max(MAX_ITEMS),
      modelPath: z.enum(['haiku', 'haiku+sonnet', 'fallback']),
      promptVersion: versionTag,
      inputTokens: count,
      outputTokens: count,
      costMicroUsd: count,
    }),
  },
  'tutor.question.answered': {
    sources: ['tutor'],
    data: z.strictObject({
      userId,
      conversationId: opaqueId,
      messageId: opaqueId,
      // contextType: api.md §4 POST /v1/conversations. lessonVersion only exists for lesson context.
      contextType: z.enum(['lesson', 'exercise', 'examReview']),
      contextId: opaqueId,
      lessonVersion: positiveCount.optional(),
      topicIds,
      route: z.enum(['R1', 'R2', 'R3', 'OFFTOPIC', 'REFUSED']),
      model: opaqueId,
      promptVersion: versionTag,
      inputTokens: count,
      outputTokens: count,
      cacheReadTokens: count,
      costMicroUsd: count,
      latencyMs: count,
      difficultyTags: z.array(code).max(20),
      outcome: code,
    }),
  },
  'tutor.feedback.given': {
    sources: ['tutor'],
    data: z.strictObject({
      userId,
      messageId: opaqueId,
      contextId: opaqueId,
      rating: z.enum(['helpful', 'not_helpful']),
      reasonCode: code.optional(),
    }),
  },
  'ai.quota.exceeded': {
    sources: ['tutor'],
    data: z.strictObject({
      userId,
      tier,
      window: z.enum(['daily', 'monthly', 'deep', 'grading']),
      resetsAt: timestamp,
    }),
  },
  'ai.spend.threshold.crossed': {
    sources: ['tutor'],
    data: z.strictObject({
      month,
      pool: z.enum(['free', 'paid', 'total']),
      thresholdPct: z.union([z.literal(70), z.literal(85), z.literal(95), z.literal(100)]),
      spendUsd: amount,
      capUsd: amount,
    }),
  },
  'ai.circuit.changed': {
    sources: ['tutor'],
    data: z.strictObject({
      profileId: opaqueId,
      state: z.enum(['OPEN', 'HALF_OPEN', 'CLOSED']),
      reason: code,
    }),
  },
  'ai.cap.changed': {
    sources: ['tutor'],
    data: z.strictObject({
      month,
      oldCapUsd: amount,
      newCapUsd: amount,
      pools: z.strictObject({ free: amount, paid: amount }),
      actorAdminId: opaqueId,
    }),
  },
});
