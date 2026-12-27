import type { AdminComponents } from '@qmath/contracts/api';

/** The random numbers of an exam question (content/domain/variables.ts). */
export type Variables = NonNullable<AdminComponents['schemas']['Question']['variables']>;

const NUMBER = String.raw`-?\d{1,15}(?:\.\d{1,15})?`;
// Not between two digits: `not 0,5` would take out 0 and 5, and leave 0.5.
const COMMA = String.raw`\s*(?:(?<!\d),|,(?!\d))\s*`;
const LINE = new RegExp(String.raw`^([a-z]+)\s*=\s*(${NUMBER})\s+to\s+(${NUMBER})(?:\s+step\s+(${NUMBER}))?(?:\s+not\s+(${NUMBER}(?:${COMMA}${NUMBER})*))?$`, 'i');

/**
 * One random number on each line: `a = 2 to 9`, `b = -5 to 5 step 0.5 not 0, 1`. The step is 1 when it is left out. Blank
 * lines are skipped but counted, so a refused line is found by its number. Whether the values make sense is checked with the question.
 */
export function readVariables(text: string): { variables: Variables; errors: { line: number; text: string }[] } {
  const variables: Variables = [];
  const errors: { line: number; text: string }[] = [];
  text.split('\n').forEach((raw, i) => {
    const line = raw.trim();
    if (line === '') return;
    const [, name, min, max, step = '1', exclude] = LINE.exec(line) ?? [];
    if (name === undefined) errors.push({ line: i + 1, text: line });
    else variables.push({ name, min: Number(min), max: Number(max), step: Number(step), ...(exclude === undefined ? {} : { exclude: exclude.split(',').map(Number) }) });
  });
  return { variables, errors };
}

/** The same lines back, for an edit. */
export const writeVariables = (variables: Variables): string =>
  variables
    .map((v) => `${v.name} = ${v.min} to ${v.max}${v.step === 1 ? '' : ` step ${v.step}`}${v.exclude?.length ? ` not ${v.exclude.join(', ')}` : ''}`)
    .join('\n');
