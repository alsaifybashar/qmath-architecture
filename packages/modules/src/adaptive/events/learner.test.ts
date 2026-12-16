import { describe, expect, it } from 'vitest';
import * as mastery from '../engine/mastery.js';
import * as recommendations from '../engine/recommendations.js';
import { engineLearner } from './learner.js';

describe('engineLearner', () => {
  it('is the ADP-03 engine, not a stub', () => {
    expect(engineLearner).toEqual({
      applyExerciseAttempt: mastery.applyExerciseAttempt,
      applyExamGraded: mastery.applyExamGraded,
      applyLessonCompleted: mastery.applyLessonCompleted,
      applyStreak: mastery.applyStreak,
      refreshRecommendations: recommendations.refreshRecommendations,
    });
  });
});
