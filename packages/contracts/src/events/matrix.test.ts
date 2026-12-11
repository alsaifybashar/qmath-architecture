import { describe, expect, it } from 'vitest';
import {
  DETAIL_TYPES,
  GDPR_PARTICIPANT_MODULES,
  MODULES,
  MODULE_EVENT_MATRIX,
  consumersOf,
  eventCatalogue,
  publishersOf,
  type DetailType,
  type EventSourceModule,
} from './index.js';

const moduleKeys = Object.keys(MODULE_EVENT_MATRIX) as EventSourceModule[];

describe('producer/consumer matrix', () => {
  it('has a row for every module plus platform', () => {
    expect([...moduleKeys].sort()).toEqual([...MODULES, 'platform'].sort());
  });

  it('only references detail-types in the catalogue and lists none twice', () => {
    for (const module of moduleKeys) {
      for (const list of [MODULE_EVENT_MATRIX[module].publishes, MODULE_EVENT_MATRIX[module].consumes]) {
        const types: readonly string[] = list;
        expect(new Set(types).size, module).toBe(types.length);
        for (const type of types) expect(DETAIL_TYPES as readonly string[], `${module}: ${type}`).toContain(type);
      }
    }
  });

  it('agrees with the catalogue about who may publish each detail-type', () => {
    for (const detailType of DETAIL_TYPES) {
      expect([...publishersOf(detailType)].sort(), detailType).toEqual([...eventCatalogue[detailType].sources].sort());
    }
  });

  it('gives every consumed detail-type a publisher', () => {
    for (const module of moduleKeys) {
      for (const type of MODULE_EVENT_MATRIX[module].consumes) {
        expect(publishersOf(type).length, `${module} consumes ${type}`).toBeGreaterThan(0);
      }
    }
  });

  it('publishes every detail-type from some module', () => {
    for (const detailType of DETAIL_TYPES) expect(publishersOf(detailType).length, detailType).toBeGreaterThan(0);
  });

  it('matches the section 5 rows', () => {
    expect(MODULE_EVENT_MATRIX.profile.publishes.every((t: DetailType) => t.startsWith('user.'))).toBe(true);
    expect(MODULE_EVENT_MATRIX.profile.publishes).toHaveLength(11);
    expect(MODULE_EVENT_MATRIX.profile.consumes).toEqual([
      'subscription.changed',
      'gdpr.erasure.completed',
      'gdpr.export.part.ready',
      'config.deployed',
    ]);
    expect(MODULE_EVENT_MATRIX.exams.publishes).toEqual(
      expect.arrayContaining(['exercise.attempted', 'exam.started', 'exam.submitted', 'ai.grading.requested', 'exam.graded']),
    );
    expect(MODULE_EVENT_MATRIX.exams.consumes).toEqual([
      'ai.grading.completed',
      'content.published',
      'content.unpublished',
      'subscription.changed',
      'user.deleted',
      'user.export.requested',
      'config.deployed',
    ]);
    expect(MODULE_EVENT_MATRIX.tutor.consumes).toEqual([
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
    ]);
    expect(MODULE_EVENT_MATRIX.analytics.consumes).toEqual(
      expect.arrayContaining(['user.consent.changed', 'user.deleted', 'user.export.requested']),
    );
    expect(MODULE_EVENT_MATRIX.billing.consumes).toEqual([
      'user.suspended',
      'user.deletion.requested',
      'user.deletion.cancelled',
      'user.deleted',
      'user.export.requested',
      'config.deployed',
    ]);
    expect(MODULE_EVENT_MATRIX.admin.publishes).toEqual(['config.deployed']);
    expect(MODULE_EVENT_MATRIX.admin.consumes).toEqual(
      expect.arrayContaining(['ai.spend.threshold.crossed', 'ai.circuit.changed', 'user.erasure.finalized']),
    );
  });

  it('has every GDPR participant publish and consume the erasure and export fan-out', () => {
    for (const module of GDPR_PARTICIPANT_MODULES) {
      expect(MODULE_EVENT_MATRIX[module].publishes, module).toEqual(
        expect.arrayContaining(['gdpr.erasure.completed', 'gdpr.export.part.ready']),
      );
      expect(MODULE_EVENT_MATRIX[module].consumes, module).toEqual(
        expect.arrayContaining(['user.deleted', 'user.export.requested']),
      );
    }
    expect([...consumersOf('user.deleted')].sort()).toEqual([...GDPR_PARTICIPANT_MODULES].sort());
    expect(consumersOf('gdpr.erasure.completed')).toEqual(['profile']);
  });
});
