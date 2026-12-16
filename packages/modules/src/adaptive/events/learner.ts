import { applyExamGraded, applyExerciseAttempt, applyLessonCompleted, applyStreak } from '../engine/mastery.js';
import { refreshRecommendations } from '../engine/recommendations.js';
import type { Learner } from './handlers.js';

/** The adaptive engine (ADP-03) as the consumer's `Learner`. */
export const engineLearner: Learner = { applyExerciseAttempt, applyExamGraded, applyLessonCompleted, applyStreak, refreshRecommendations };
