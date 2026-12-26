import { expect, it } from 'vitest';
import { exerciseScope, isOthersDraft, unsentScope } from './answers';

it('tells the exercise draft of another student, or of nobody, from an own one and from an exam draft', () => {
  const others = (scope: string) => isOthersDraft(`qm:exam:${scope}`, 'B');
  expect([exerciseScope('A', 'E'), exerciseScope('BB', 'E'), 'exercise:E', 'exercise:B'].map(others)).toEqual([true, true, true, true]);
  expect([exerciseScope('B', 'E'), unsentScope('X'), 'X', 'practice:C:T'].map(others)).toEqual([false, false, false, false]);
});
