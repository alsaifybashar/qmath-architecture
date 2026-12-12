import { describe, expect, it } from 'vitest';
import { gridSize } from './city.js';

describe('gridSize', () => {
  it('grows by two per level from 8 and stops at 24', () => {
    expect([1, 2, 9, 30].map(gridSize)).toEqual([8, 10, 24, 24]);
  });
});
