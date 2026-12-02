import { z } from 'zod';
import { defineEvents } from '../define.js';
import { amount, code, count, opaqueId, positiveCount, s3Key, tier, timestamp, topicIds, userId } from '../primitives.js';

export const MAX_ITEMS_PER_EVENT = 100;

export const examsEvents = defineEvents({
  'exercise.attempted': {
    sources: ['exams'],
    data: z.strictObject({
      userId,
      exerciseId: opaqueId,
      lessonId: opaqueId,
      topicIds,
      attemptNo: positiveCount,
      answerType: code,
      gradingMode: z.enum(['auto', 'symbolic', 'ai']),
      correct: z.boolean(),
      score: amount,
      maxScore: amount,
      durationSec: count,
      hintsUsed: count,
    }),
  },
  'exam.started': {
    sources: ['exams'],
    data: z.strictObject({
      userId,
      attemptId: opaqueId,
      templateId: opaqueId,
      courseId: opaqueId,
      // mode: api.md §4 POST /v1/exams (`timed|adaptive`).
      mode: z.enum(['timed', 'adaptive']),
      deadline: timestamp,
      questionCount: positiveCount,
    }),
  },
  'exam.submitted': {
    sources: ['exams'],
    data: z.strictObject({
      userId,
      attemptId: opaqueId,
      reason: z.enum(['manual', 'timeout']),
      submittedAt: timestamp,
      durationSec: count,
      pendingAiItems: count,
      pendingSymbolicItems: count,
    }),
  },
  'ai.grading.requested': {
    sources: ['exams'],
    data: z.strictObject({
      requestId: opaqueId,
      kind: z.enum(['exercise', 'exam']),
      attemptId: opaqueId,
      userId,
      tier,
      items: z
        .array(
          z.strictObject({
            questionId: opaqueId,
            answerS3Key: s3Key,
            gradingPackKey: s3Key,
            maxScore: amount,
            symbolicFinalCorrect: z.boolean().optional(),
          }),
        )
        .min(1)
        .max(MAX_ITEMS_PER_EVENT),
    }),
  },
  'exam.graded': {
    sources: ['exams'],
    data: z.strictObject({
      userId,
      attemptId: opaqueId,
      templateId: opaqueId,
      courseId: opaqueId,
      score: amount,
      maxScore: amount,
      passed: z.boolean(),
      durationSec: count,
      attemptNo: positiveCount,
      final: z.boolean(),
      perTopic: z
        .array(z.strictObject({ topicId: opaqueId, score: amount, max: amount }))
        .max(MAX_ITEMS_PER_EVENT),
    }),
  },
});
