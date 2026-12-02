/** The eleven business modules (ADR-0005). */
export const MODULES = [
  'profile',
  'content',
  'exams',
  'tutor',
  'analytics',
  'adaptive',
  'planner',
  'notifications',
  'gamification',
  'billing',
  'admin',
] as const;

export type Module = (typeof MODULES)[number];

/** `platform` publishes only the optional CI deployment event. */
export const EVENT_SOURCE_MODULES = [...MODULES, 'platform'] as const;

export type EventSourceModule = (typeof EVENT_SOURCE_MODULES)[number];

/** Modules that hold user data and take part in GDPR export and erasure (events.md §6). */
export const GDPR_PARTICIPANT_MODULES = [
  'content',
  'exams',
  'tutor',
  'analytics',
  'adaptive',
  'planner',
  'notifications',
  'gamification',
  'billing',
] as const satisfies readonly Module[];

export type GdprParticipantModule = (typeof GDPR_PARTICIPANT_MODULES)[number];

export type EventSource = `qmath.${EventSourceModule}`;

export function eventSource(module: EventSourceModule): EventSource {
  return `qmath.${module}`;
}
