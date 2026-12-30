import { describe, expect, it } from 'vitest';
import { deltaView } from './delta';

const words = { up: 'Up', down: 'Down', flat: 'No change' };

describe('deltaView', () => {
  it('shows a rise in a good-when-up figure as green with arrow, word and percent', () => {
    expect(deltaView(112, 100, { better: 'up' }, words)).toEqual({ direction: 'up', tone: 'good', arrow: '▲', text: 'Up 12%' });
  });

  it('shows a fall in a good-when-up figure as red', () => {
    expect(deltaView(34, 37, { better: 'up' }, words)).toMatchObject({ direction: 'down', tone: 'bad', arrow: '▼', text: 'Down 8.1%' });
  });

  it('turns the colour when down is better: more errors is red, fewer is green', () => {
    expect(deltaView(14, 10, { better: 'down' }, words)).toMatchObject({ direction: 'up', tone: 'bad', text: 'Up 40%' });
    expect(deltaView(380, 440, { better: 'down', absolute: ' ms' }, words)).toMatchObject({ direction: 'down', tone: 'good', text: 'Down 60 ms' });
  });

  it('uses the plain difference with a suffix when asked', () => {
    expect(deltaView(71, 69, { better: 'up', absolute: ' points' }, words).text).toBe('Up 2 points');
  });

  it.each([
    [100, 100],
    [100.4, 100],
    [Number.NaN, 100],
    [5, Number.POSITIVE_INFINITY],
  ])('calls %s against %s no change, in neutral grey', (value, previous) => {
    expect(deltaView(value, previous, { better: 'up' }, words)).toEqual({ direction: 'flat', tone: 'neutral', arrow: '–', text: 'No change' });
  });

  it('gives no percentage from zero, only the direction', () => {
    expect(deltaView(5, 0, { better: 'up' }, words)).toEqual({ direction: 'up', tone: 'good', arrow: '▲', text: 'Up' });
    expect(deltaView(0, 0, { better: 'up' }, words).direction).toBe('flat');
  });
});
