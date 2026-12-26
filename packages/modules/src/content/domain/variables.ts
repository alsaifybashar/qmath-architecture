import type { Locale } from './catalog.js';
import { isReservedName, parseExpression, substitute, type Expression } from './expression.js';
import type { QuestionPackRow } from './question.js';

/** One random number of a question: min, min + step, ... up to max, without the excluded values. */
export interface Variable {
  name: string;
  min: number;
  max: number;
  step: number;
  exclude?: number[];
}

/**
 * The parts of a numeric or symbolic question that use its variables. Texts hold `{{expression}}`, replaced by its value.
 * A numeric key is an expression in the variables; in a symbolic key or form, any other single letter is a free symbol.
 */
export type VariableQuestion = Pick<QuestionPackRow, 'type' | 'stem' | 'answer_key' | 'symbolic_form' | 'solution' | 'tolerance'>;
export type Values = ReadonlyMap<string, number>;
export interface VariableError {
  path: string;
  message: string;
}

/** Every combination is checked, so there is a limit to how many a question may have. */
const MAX_COMBINATIONS = 10_000;
const MAX_VARIABLES = 10;
const MAX_PLACEHOLDERS = 50;
const MAX_ABS = 1_000_000;
const PLACEHOLDER = /\{\{([^{}]+)\}\}/g;
const LOCALES = ['en', 'sv'] as const;

const sixDecimals = (value: number) => Number(value.toFixed(6));
const isShort = (value: unknown): value is number => typeof value === 'number' && Math.abs(value) <= MAX_ABS && sixDecimals(value) === value;
const countOf = (v: Variable) => Math.floor((v.max - v.min) / v.step + 1e-6) + 1;
const valuesOf = (v: Variable): number[] =>
  Array.from({ length: countOf(v) }, (_, i) => sixDecimals(v.min + i * v.step)).filter((value) => !v.exclude?.includes(value));

function definitionErrors(input: unknown): VariableError[] {
  if (!Array.isArray(input) || input.length === 0 || input.length > MAX_VARIABLES) {
    return [{ path: 'variables', message: `Must be a list of 1 to ${MAX_VARIABLES} variables` }];
  }
  const errors: VariableError[] = [];
  const seen = new Set<unknown>();
  input.forEach((item: unknown, i) => {
    const refuse = (message: string, field = '') => void errors.push({ path: `variables.${i}${field}`, message });
    if (typeof item !== 'object' || item === null) return refuse('Must be an object');
    const { name, min, max, step, exclude = [], ...rest } = item as Record<string, unknown>;
    if (Object.keys(rest).length > 0) return refuse(`Unknown fields: ${Object.keys(rest).join(', ')}`);
    if (typeof name !== 'string' || !/^[A-Za-z]{1,20}$/.test(name) || isReservedName(name)) return refuse('Must be 1 to 20 letters, and not a function or constant', '.name');
    if (seen.has(name)) return refuse('Must be unique', '.name');
    seen.add(name);
    if (![min, max, step].every(isShort)) return refuse('min, max and step are numbers up to 1 000 000 with at most 6 decimals');
    if (!Array.isArray(exclude) || !exclude.every(isShort)) return refuse('Must be a list of numbers', '.exclude');
    const variable = { name, min, max, step, exclude } as Variable;
    if (variable.step <= 0 || variable.max < variable.min) return refuse('step must be above 0, and max at least min');
    if (countOf(variable) > MAX_COMBINATIONS) return refuse(`Has more than ${MAX_COMBINATIONS} values`);
    if (valuesOf(variable).length === 0) return refuse('Every value is excluded', '.exclude');
  });
  if (errors.length === 0 && (input as Variable[]).reduce((n, v) => n * valuesOf(v).length, 1) > MAX_COMBINATIONS) {
    errors.push({ path: 'variables', message: `Together the variables have more than ${MAX_COMBINATIONS} combinations` });
  }
  return errors;
}

const combinations = (variables: readonly Variable[]): Values[] =>
  variables.reduce<Map<string, number>[]>((all, v) => {
    const values = valuesOf(v);
    return all.flatMap((chosen) => values.map((value) => new Map(chosen).set(v.name, value)));
  }, [new Map()]);

const SAMPLES = 12;
/** Fixed, unrelated points in the grader's range of [-3, 3]. */
const sample = (point: number, symbol: number) => 3 * Math.sin(12.9898 * (point + 1) + 78.233 * (symbol + 1));

/** Defined for these numbers: a key with free symbols must have a real value at some sample point. */
function assertDefined({ names, evaluate }: Expression, values: Values): void {
  const symbols = [...names].filter((name) => !values.has(name));
  if (symbols.length === 0) return void evaluate(values);
  let error: unknown;
  for (let point = 0; point < SAMPLES; point++) {
    try {
      return void evaluate(new Map([...values, ...symbols.map((name, i) => [name, sample(point, i)] as const)]));
    } catch (e) {
      error = e;
    }
  }
  throw error;
}

/** A computed key, and whether six decimals write it exactly. That form is without binary noise: 3 * 0.1 is 0.3. */
function numericKey(expression: Expression, values: Values): { key: number; exact: boolean } {
  const value = expression.evaluate(values);
  const short = sixDecimals(value);
  const exact = Math.abs(short - value) <= 1e-13 * Math.abs(value);
  return { key: exact ? short : value, exact };
}

/** A value as students read it, with at most six decimals. Throws when that is not the number any more. */
function valueText(value: number): string {
  const shown = sixDecimals(value);
  const text = String(shown);
  if (Math.abs(shown - value) > 1e-3 * Math.abs(value) || text.includes('e')) throw new Error('Too small or too large to show');
  return text;
}

/** The fields that hold a key, as text. The grader reads a symbolic question's form before its key. */
function keysOf(q: VariableQuestion): [path: string, key: unknown][] {
  const key: [string, unknown] = ['answerKey', typeof q.answer_key === 'number' ? String(q.answer_key) : q.answer_key];
  return q.type === 'symbolic' && q.symbolic_form !== null ? [key, ['symbolicForm', q.symbolic_form]] : [key];
}

/**
 * Everything wrong with a question's variables, so that no drawn combination can fail later: the definition, a name or
 * expression that cannot be read, a key that uses a number the student is not shown, and a value or key that is
 * undefined, or cannot be typed exactly without a tolerance, for some combination.
 */
export function variableErrors(input: unknown, q: VariableQuestion): VariableError[] {
  const errors = definitionErrors(input);
  if (errors.length > 0) return errors;
  if (q.type !== 'numeric' && q.type !== 'symbolic') return [{ path: 'variables', message: 'Only a numeric or symbolic question has variables' }];
  const variables = input as Variable[];
  const isVariable = (name: string) => variables.some((v) => v.name === name);
  const checks: { path: string; check: (values: Values) => void }[] = [];
  const parse = (path: string, source: string, allowed: (name: string) => boolean): Expression | undefined => {
    try {
      return parseExpression(source, allowed);
    } catch (error) {
      errors.push({ path, message: (error as Error).message });
      return undefined;
    }
  };

  const shown: Record<Locale, Set<string>> = { en: new Set(), sv: new Set() };
  for (const [field, text] of [['stem', q.stem], ['solution', q.solution]] as const) {
    for (const locale of LOCALES) {
      const path = `${field}.${locale}`;
      for (const source of new Set([...(text?.[locale] ?? '').matchAll(PLACEHOLDER)].map((m) => m[1] as string))) {
        const expression = parse(path, source, isVariable);
        if (!expression) continue;
        if (field === 'stem') expression.names.forEach((name) => shown[locale].add(name));
        checks.push({ path, check: (values) => void valueText(expression.evaluate(values)) });
      }
    }
  }
  if (checks.length > MAX_PLACEHOLDERS) return [{ path: 'stem', message: `The texts have more than ${MAX_PLACEHOLDERS} different {{...}} parts` }];

  const mustBeExact = q.type === 'numeric' && !(Number(q.tolerance) > 0);
  for (const [path, key] of keysOf(q)) {
    if (typeof key !== 'string') {
      errors.push({ path, message: 'Must be an expression' });
      continue;
    }
    const expression = parse(path, key, (name) => isVariable(name) || (q.type === 'symbolic' && name.length === 1));
    if (!expression) continue;
    for (const locale of LOCALES) {
      const hidden = [...expression.names].filter((name) => isVariable(name) && !shown[locale].has(name));
      if (hidden.length > 0) errors.push({ path: `stem.${locale}`, message: `Does not show ${hidden.join(', ')}, which the answer key uses` });
    }
    checks.push({
      path,
      check: (values) => {
        assertDefined(expression, values);
        if (mustBeExact && !numericKey(expression, values).exact) throw new Error('Needs a tolerance: the answer has more than 6 decimals');
      },
    });
  }
  if (errors.length > 0) return errors;

  const all = combinations(variables);
  for (const { path, check } of checks) {
    for (const values of all) {
      try {
        check(values);
      } catch (error) {
        errors.push({ path, message: `${(error as Error).message} for ${[...values].map(([name, value]) => `${name} = ${value}`).join(', ')}` });
        break;
      }
    }
  }
  return errors;
}

/** Draws one value of each variable. The same random sequence gives the same values. */
export const drawValues = (variables: readonly Variable[], random: () => number): Values =>
  new Map(
    variables.map((v) => {
      const values = valuesOf(v);
      return [v.name, values[Math.floor(random() * values.length)] as number];
    }),
  );

function fillText(text: string, values: Values, locale: Locale): string {
  return text.replace(PLACEHOLDER, (_, source: string, at: number) => {
    const value = valueText(parseExpression(source, (name) => values.has(name)).evaluate(values));
    if (locale === 'en') return value;
    // A Swedish decimal comma; inside maths it needs braces, or KaTeX puts a space after it.
    const inMaths = (text.slice(0, at).replaceAll('\\$', '').match(/\$\$?/g)?.length ?? 0) % 2 === 1;
    return value.replace('.', inMaths ? '{,}' : ',');
  });
}

const fillBoth = (text: Record<Locale, string>, values: Values): Record<Locale, string> => ({
  en: fillText(text.en, values, 'en'),
  sv: fillText(text.sv, values, 'sv'),
});

/** The question with these numbers: texts, key and solution. For a question that `variableErrors` accepts. */
export function fillQuestion(q: VariableQuestion, values: Values): Pick<VariableQuestion, 'stem' | 'answer_key' | 'symbolic_form' | 'solution'> {
  const key = String(q.answer_key);
  return {
    stem: fillBoth(q.stem, values),
    answer_key: q.type === 'numeric' ? numericKey(parseExpression(key, (name) => values.has(name)), values).key : substitute(key, values),
    symbolic_form: q.symbolic_form === null ? null : substitute(q.symbolic_form, values),
    solution: q.solution === null ? null : fillBoth(q.solution, values),
  };
}
