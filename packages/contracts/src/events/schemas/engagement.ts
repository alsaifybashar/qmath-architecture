import { z } from 'zod';
import { defineEvents } from '../define.js';
import {
  calendarDate,
  code,
  count,
  locale,
  opaqueId,
  timestamp,
  unitInterval,
  userId,
} from '../primitives.js';

const MAX_TOPICS = 100;

export const engagementEvents = defineEvents({
  'profile.mastery.updated': {
    sources: ['adaptive'],
    data: z.strictObject({
      userId,
      courseId: opaqueId,
      topics: z
        .array(z.strictObject({ topicId: opaqueId, mastery: unitInterval, delta: z.number().min(-1).max(1) }))
        .max(MAX_TOPICS),
    }),
  },
  'recommendation.updated': {
    sources: ['adaptive'],
    data: z.strictObject({
      userId,
      recommendationId: opaqueId,
      nextItem: z.strictObject({ type: code, id: opaqueId }),
      reasonCode: code,
    }),
  },
  'planner.item.completed': {
    sources: ['planner'],
    data: z.strictObject({ userId, itemId: opaqueId, itemType: code, completedAt: timestamp }),
  },
  'planner.reminder.due': {
    sources: ['planner'],
    data: z.strictObject({
      userId,
      itemId: opaqueId,
      reminderId: opaqueId,
      kind: z.enum(['item', 'digest']),
      itemType: code,
      // The only user-authored free text allowed on the bus (events.md §4).
      title: z.string().max(120),
      dueAt: timestamp,
      channels: z.array(z.enum(['email', 'inapp'])).min(1).max(2),
      locale,
    }),
  },
  'study.streak.updated': {
    sources: ['planner'],
    data: z.strictObject({ userId, currentDays: count, longestDays: count, date: calendarDate }),
  },
  'study.streak.at-risk': {
    sources: ['planner'],
    data: z.strictObject({ userId, currentDays: count }),
  },
  'achievement.unlocked': {
    sources: ['gamification'],
    data: z.strictObject({
      userId,
      achievementId: opaqueId,
      category: code,
      unlockedAt: timestamp,
      pointsAwarded: count,
    }),
  },
  'city.level.changed': {
    sources: ['gamification'],
    data: z.strictObject({ userId, previousLevel: count, level: count }),
  },
});
