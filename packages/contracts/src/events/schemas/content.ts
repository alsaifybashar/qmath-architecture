import { z } from 'zod';
import { defineEvents } from '../define.js';
import { DIFFICULTY_LEVELS } from '../difficulty/index.js';
import { count, locale, opaqueId, positiveCount, s3Key, timestamp, topicIds, userId } from '../primitives.js';

const itemType = z.enum(['course', 'lesson', 'exercise', 'visualization', 'examQuestion', 'examTemplate']);

export const contentEvents = defineEvents({
  'content.published': {
    sources: ['content'],
    data: z.strictObject({
      itemType,
      itemId: opaqueId,
      version: positiveCount,
      courseId: opaqueId,
      topicIds,
      locales: z.array(locale).min(1).max(2),
      contextPackKey: s3Key.optional(),
      difficulty: z.enum(DIFFICULTY_LEVELS).optional(),
      publishJobId: opaqueId,
    }),
  },
  'content.unpublished': {
    sources: ['content'],
    data: z.strictObject({ itemType, itemId: opaqueId, version: positiveCount }),
  },
  'lesson.completed': {
    sources: ['content'],
    data: z.strictObject({
      userId,
      courseId: opaqueId,
      lessonId: opaqueId,
      topicIds,
      timeSpentSec: count,
      completedAt: timestamp,
      locale,
    }),
  },
});
