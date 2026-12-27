import { describe, expect, it } from 'vitest';
import { readVariables, writeVariables } from './variables-text';

describe('random numbers as text', () => {
  it('reads one number per line, with step 1 when it is left out, and writes the same lines back', () => {
    const text = 'a = 2 to 9\nb = -5 to 5 step 0.5 not 0, 1\nspeed = 1.25 to 1.25 not -1';
    const variables = [
      { name: 'a', min: 2, max: 9, step: 1 },
      { name: 'b', min: -5, max: 5, step: 0.5, exclude: [0, 1] },
      { name: 'speed', min: 1.25, max: 1.25, step: 1, exclude: [-1] },
    ];
    expect(readVariables(text)).toEqual({ variables, errors: [] });
    expect(writeVariables(variables)).toBe(text);
    expect(readVariables('\r\n  A=2 TO 9  STEP 2 Not 4 ,6,-1\r\n').variables).toEqual([{ name: 'A', min: 2, max: 9, step: 2, exclude: [4, 6, -1] }]);
    expect(readVariables(' \n')).toEqual({ variables: [], errors: [] });
  });

  it.each([
    'a', 'a = 2', 'a 2 to 9', 'a = 2-9', 'a = 2..9', 'a = 2 till 9', '= 2 to 9', 'a1 = 2 to 9', '{{a}} = 2 to 9', 'a = b to 9',
    'a = 0,5 to 2', 'a = 0 to 3 step 0.5 not 0,5', 'a = 2 to 9 not 3, 4,5', 'a = \u22125 to 5', 'a = 2 to 9 step', 'a = 2 to 9 steg 2', 'a = 2 to 9 not', 'a = 2 to 9 not 3 4', 'a = 2 to 9 not 3,', 'a = 2 to 9 not 3 step 2', 'a = 2 to 9, b = 1 to 3', 'a = 1e3 to 2e3',
  ])('refuses "%s" with its line, and reads the other lines', (line) => {
    expect(readVariables(`x = 1 to 2\n\n${line}\ny = 1 to 2`)).toEqual({
      variables: [{ name: 'x', min: 1, max: 2, step: 1 }, { name: 'y', min: 1, max: 2, step: 1 }],
      errors: [{ line: 3, text: line }],
    });
  });

  it('reads a very long line fast', () => {
    const start = performance.now();
    for (const line of [`a = 2 to 9 not ${'1, '.repeat(100_000)}`, `${'a'.repeat(300_000)}!`, `a =${' '.repeat(100_000)}x`]) expect(readVariables(line).errors).toHaveLength(1);
    expect(performance.now() - start).toBeLessThan(2_000);
  });
});
