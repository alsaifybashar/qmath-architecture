import type { DetailType } from './catalogue.js';
import type { EventSourceModule } from './modules.js';

export interface ModuleEventRoles {
  readonly publishes: readonly DetailType[];
  readonly consumes: readonly DetailType[];
}

const USER_EVENTS = [
  'user.created',
  'user.updated',
  'user.consent.changed',
  'user.suspended',
  'user.reinstated',
  'user.deletion.requested',
  'user.deletion.cancelled',
  'user.deleted',
  'user.erasure.finalized',
  'user.export.requested',
  'user.export.ready',
  'user.inactivity.warned',
] as const satisfies readonly DetailType[];

const GDPR_PART_EVENTS = ['gdpr.erasure.completed', 'gdpr.export.part.ready'] as const satisfies readonly DetailType[];

/**
 * Producer/consumer matrix from events.md §5, with "see §3" expanded from the §3 rule table
 * (one rule per consuming module). `exam.graded` for notifications is filtered to `data.final = true`
 * by the rule, not here. Every module with student routes consumes `config.deployed` to keep its own copy of its
 * maintenance state (modules never read admin.maintenance).
 */
export const MODULE_EVENT_MATRIX = {
  profile: {
    publishes: USER_EVENTS,
    consumes: ['subscription.changed', 'gdpr.erasure.completed', 'gdpr.export.part.ready', 'config.deployed'],
  },
  content: {
    publishes: ['content.published', 'content.unpublished', 'lesson.completed', ...GDPR_PART_EVENTS],
    consumes: ['subscription.changed', 'user.deleted', 'user.export.requested', 'config.deployed'],
  },
  exams: {
    publishes: [
      'exercise.attempted',
      'exam.started',
      'exam.submitted',
      'ai.grading.requested',
      'exam.graded',
      ...GDPR_PART_EVENTS,
    ],
    consumes: [
      'ai.grading.completed',
      'content.published',
      'content.unpublished',
      'subscription.changed',
      'user.deleted',
      'user.export.requested',
      'config.deployed',
    ],
  },
  tutor: {
    publishes: [
      'ai.grading.completed',
      'tutor.question.answered',
      'tutor.feedback.given',
      'ai.quota.exceeded',
      'ai.spend.threshold.crossed',
      'ai.circuit.changed',
      'ai.cap.changed',
      ...GDPR_PART_EVENTS,
    ],
    consumes: [
      'ai.grading.requested',
      'exam.started',
      'exam.submitted',
      'subscription.changed',
      'content.published',
      'user.suspended',
      'user.reinstated',
      'user.deleted',
      'user.export.requested',
      'config.deployed',
    ],
  },
  analytics: {
    publishes: GDPR_PART_EVENTS,
    consumes: [
      'user.consent.changed',
      'user.deleted',
      'user.export.requested',
      // Firehose rule `analytics-domain-to-firehose`
      'lesson.completed',
      'exercise.attempted',
      'exam.started',
      'exam.submitted',
      'exam.graded',
      'tutor.question.answered',
      'tutor.feedback.given',
      'achievement.unlocked',
      'city.level.changed',
      'profile.mastery.updated',
      'user.created',
      'ai.quota.exceeded',
      'config.deployed',
    ],
  },
  adaptive: {
    publishes: ['profile.mastery.updated', 'recommendation.updated', ...GDPR_PART_EVENTS],
    consumes: [
      'user.created',
      'lesson.completed',
      'exercise.attempted',
      'exam.graded',
      'tutor.question.answered',
      'achievement.unlocked',
      'study.streak.updated',
      'content.published',
      'content.unpublished',
      'subscription.changed',
      'user.deleted',
      'user.export.requested',
      'config.deployed',
    ],
  },
  planner: {
    publishes: [
      'planner.item.completed',
      'planner.reminder.due',
      'study.streak.updated',
      'study.streak.at-risk',
      ...GDPR_PART_EVENTS,
    ],
    consumes: [
      'lesson.completed',
      'exercise.attempted',
      'exam.graded',
      'user.updated',
      'profile.mastery.updated',
      'user.deletion.requested',
      'user.deletion.cancelled',
      'user.deleted',
      'user.export.requested',
      'config.deployed',
    ],
  },
  notifications: {
    publishes: GDPR_PART_EVENTS,
    consumes: [
      'user.created',
      'user.updated',
      'user.consent.changed',
      'user.suspended',
      'user.deletion.requested',
      'user.deletion.cancelled',
      'user.export.ready',
      'user.inactivity.warned',
      'planner.reminder.due',
      'study.streak.at-risk',
      'exam.graded',
      'achievement.unlocked',
      'city.level.changed',
      'recommendation.updated',
      'ai.quota.exceeded',
      'ai.spend.threshold.crossed',
      'subscription.changed',
      'payment.failed',
      'refund.issued',
      'user.deleted',
      'user.export.requested',
      'config.deployed',
    ],
  },
  gamification: {
    publishes: ['achievement.unlocked', 'city.level.changed', ...GDPR_PART_EVENTS],
    consumes: [
      'user.created',
      'lesson.completed',
      'exercise.attempted',
      'exam.graded',
      'planner.item.completed',
      'study.streak.updated',
      'profile.mastery.updated',
      'user.deleted',
      'user.export.requested',
      'config.deployed',
    ],
  },
  billing: {
    publishes: ['subscription.changed', 'payment.failed', 'refund.issued', ...GDPR_PART_EVENTS],
    consumes: [
      'user.suspended',
      'user.deletion.requested',
      'user.deletion.cancelled',
      'user.deleted',
      'user.export.requested',
      'config.deployed',
    ],
  },
  admin: {
    publishes: ['config.deployed'],
    consumes: ['ai.spend.threshold.crossed', 'ai.circuit.changed', 'user.erasure.finalized', 'content.published', 'config.deployed'],
  },
  platform: {
    publishes: ['platform.deployment.completed'],
    consumes: [],
  },
} as const satisfies Record<EventSourceModule, ModuleEventRoles>;

export function consumersOf(detailType: DetailType): readonly EventSourceModule[] {
  return (Object.keys(MODULE_EVENT_MATRIX) as EventSourceModule[]).filter((module) =>
    (MODULE_EVENT_MATRIX[module].consumes as readonly DetailType[]).includes(detailType),
  );
}

export function publishersOf(detailType: DetailType): readonly EventSourceModule[] {
  return (Object.keys(MODULE_EVENT_MATRIX) as EventSourceModule[]).filter((module) =>
    (MODULE_EVENT_MATRIX[module].publishes as readonly DetailType[]).includes(detailType),
  );
}
