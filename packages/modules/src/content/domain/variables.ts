import type { Locale } from './catalog.js';
import { isReservedName, parseExpression, substitute, type Expression, type NumValues } from './expression.js';
import { asGrader, decimal, fromNumber, toFloat, type Num } from './number.js';
import type { QuestionPackRow } from './question.js';
import { readText, textProblems, writeText } from './texts.js';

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
export type VariableQuestion = Pick<QuestionPackRow, 'type' | 'stem' | 'answer_key' | 'symbolic_form' | 'solution' | 'tolerance' | 'units'> & Partial<Pick<QuestionPackRow, 'options' | 'rubric'>>;
export type Values = ReadonlyMap<string, number>;
export interface VariableError {
  path: string;
  message: string;
}

/** Every combination is checked, so there is a limit to how many a question may have. */
const MAX_COMBINATIONS = 10_000;
const MAX_VARIABLES = 10;
const MAX_EXCLUDED = 1_000;
/** Characters of expressions times combinations: keeps the check, which runs in the publish request, to a second or two. */
const MAX_WORK = 30_000_000;
/** Texts and numbers in them, which are read again for every student who starts the exam. */
const MAX_TEXT = 10_000;
const MAX_PLACEHOLDERS = 100;
const MAX_ABS = 1_000_000;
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
    if (!Array.isArray(exclude) || exclude.length > MAX_EXCLUDED || !exclude.every(isShort)) return refuse(`Must be a list of at most ${MAX_EXCLUDED} numbers`, '.exclude');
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

/**
 * What is wrong with a symbolic key for these numbers. The grader compares it with the answer at such points, in floats
 * and within 1e-9: the key needs a real value at one of them, and no value that cancellation leaves without digits.
 */
function symbolicProblem({ names, evaluate }: Expression, values: Values): string | undefined {
  const nums = new Map([...toNums(values)].map(([name, value]) => [name, asGrader(value)] as const));
  const symbols = [...names].filter((name) => !values.has(name));
  let defined = false;
  for (let point = 0; point < (symbols.length === 0 ? 1 : SAMPLES); point++) {
    symbols.forEach((name, i) => nums.set(name, { value: sample(point, i), error: 0 }));
    const value = evaluate(nums);
    if (!value) continue;
    defined = true;
    const float = toFloat(value);
    if (float.error > 1e-10 * Math.max(1, Math.abs(float.value))) return 'Loses too many digits to grade';
  }
  return defined ? undefined : 'Undefined';
}

const toNums = (values: Values): NumValues => new Map([...values].map(([name, value]) => [name, fromNumber(value)]));
const toleranceOf = (q: VariableQuestion) => (q.type === 'numeric' ? Number(q.tolerance ?? 0) : 0);

/** The key as the number that a student's typed answer is compared with. */
const keyNumber = (key: Num): number => Number(decimal(key, 0) ?? toFloat(key).value);

const stringsIn = (value: unknown): string[] =>
  typeof value === 'string' ? [value] : typeof value === 'object' && value !== null ? Object.values(value).flatMap(stringsIn) : [];

/** The fields that hold a key, as text. The grader reads a symbolic question's form before its key. */
function keysOf(q: VariableQuestion): [path: string, key: unknown][] {
  const key: [string, unknown] = ['answerKey', typeof q.answer_key === 'number' ? String(q.answer_key) : q.answer_key];
  return q.type === 'symbolic' && q.symbolic_form !== null ? [key, ['symbolicForm', q.symbolic_form]] : [key];
}

/**
 * Everything wrong with a question's variables. For every combination of an accepted question the texts and the key are
 * defined, the stem shows exact numbers that decide the key, and the key accepts the answer written with at most six
 * decimals. In doubt it refuses: a wrong refusal costs the author a rewrite, a wrong key costs a student the point.
 */
export function variableErrors(input: unknown, q: VariableQuestion): VariableError[] {
  const errors = definitionErrors(input);
  if (errors.length > 0) return errors;
  if (q.type !== 'numeric' && q.type !== 'symbolic') return [{ path: 'variables', message: 'Only a numeric or symbolic question has variables' }];
  if (q.type === 'symbolic') {
    // The grader reads a request with either of them as a numeric one, where the key's free symbols are a parse error.
    if (q.tolerance !== null) errors.push({ path: 'tolerance', message: 'A symbolic question with variables has no tolerance' });
    if (q.units !== null) errors.push({ path: 'units', message: 'A symbolic question with variables has no units' });
    if (errors.length > 0) return errors;
  }
  const variables = input as Variable[];
  const isVariable = (name: string) => variables.some((v) => v.name === name);
  let work = 0;
  const parse = (path: string, source: string, allowed: (name: string) => boolean, floats = false): Expression | undefined => {
    try {
      const expression = parseExpression(source, allowed, floats);
      work += source.length * ([...expression.names].every(isVariable) ? 1 : SAMPLES);
      return expression;
    } catch (error) {
      errors.push({ path, message: (error as Error).message });
      return undefined;
    }
  };

  const texts: { path: string; tolerance: number; inStem: boolean; expressions: Expression[] }[] = [];
  for (const [field, text] of [['stem', q.stem], ['solution', q.solution]] as const) {
    for (const locale of LOCALES) {
      const path = `${field}.${locale}`;
      const source = text?.[locale] ?? '';
      if (source.length > MAX_TEXT || source.split('{{').length > MAX_PLACEHOLDERS + 1) {
        errors.push({ path, message: `Has more than ${MAX_TEXT} characters or ${MAX_PLACEHOLDERS} {{...}}` });
        continue;
      }
      const { placeholders, problems } = readText(source, locale);
      for (const message of problems) errors.push({ path, message });
      for (const p of placeholders) if (p.problem) errors.push({ path, message: `{{${p.source}}}: ${p.problem}` });
      const expressions = [...new Set(placeholders.map((p) => p.source))].flatMap((source) => parse(path, source, isVariable) ?? []);
      // The stem is what the student calculates with, so it is never rounded.
      texts.push({ path, inStem: field === 'stem', tolerance: field === 'stem' ? 0 : toleranceOf(q), expressions });
    }
  }
  for (const path of ['options', 'rubric'] as const) {
    for (const text of stringsIn(q[path])) {
      if (text.length > MAX_TEXT) errors.push({ path, message: `Has more than ${MAX_TEXT} characters` });
      else for (const message of [...(text.includes('{{') ? ['Cannot hold {{...}}'] : []), ...textProblems(text)]) errors.push({ path, message });
    }
  }
  const keys = keysOf(q).flatMap(([path, key]) => {
    if (typeof key !== 'string') {
      errors.push({ path, message: 'Must be an expression' });
      return [];
    }
    const expression = parse(path, key, (name) => isVariable(name) || (q.type === 'symbolic' && name.length === 1), q.type === 'symbolic');
    return expression ? [{ path, key, expression }] : [];
  });
  if (errors.length > 0) return errors;

  const all = combinations(variables);
  if (work * all.length > MAX_WORK) return [{ path: 'variables', message: 'Too many combinations for this many and this long expressions; use fewer values' }];
  const named = (values: Values) => [...values].map(([name, value]) => `${name} = ${value}`).join(', ');
  const refuse = (path: string, message: string) => {
    if (!errors.some((e) => e.path === path)) errors.push({ path, message });
  };
  const tolerance = toleranceOf(q);
  /** Per stem: the first combination that shows these numbers, and its key. */
  const seen = new Map<string, { values: Values; key: string }>();
  for (const values of all) {
    // One faulty combination is enough to refuse.
    if (errors.length > 0) break;
    const nums = toNums(values);
    const drawnKeys = keys.map(({ path, key, expression }) => {
      if (q.type === 'symbolic') {
        const problem = symbolicProblem(expression, values);
        if (problem) refuse(path, `${problem} for ${named(values)}`);
        return substitute(key, values);
      }
      const value = expression.evaluate(nums);
      if (!value) {
        refuse(path, `Undefined for ${named(values)}`);
        return '';
      }
      if (decimal(value, tolerance) === undefined) refuse(path, `Needs a larger tolerance: six decimals do not write the answer for ${named(values)}`);
      else if (tolerance === 0 && Math.abs(keyNumber(value)) * 1e6 > Number.MAX_SAFE_INTEGER && !Number.isSafeInteger(keyNumber(value))) {
        refuse(path, `Too many digits to compare exactly for ${named(values)}`);
      }
      return String(keyNumber(value));
    });
    for (const { path, inStem, tolerance: rounding, expressions } of texts) {
      const shown = expressions.map((expression) => {
        const value = expression.evaluate(nums);
        const text = value && decimal(value, rounding);
        if (text === undefined) refuse(path, `${value ? 'Cannot be written exactly with six decimals' : 'Undefined'} for ${named(values)}`);
        return text;
      });
      if (!inStem) continue;
      const signature = JSON.stringify([path, shown]);
      const key = drawnKeys.join('|');
      const first = seen.get(signature);
      if (!first) seen.set(signature, { values, key });
      else if (first.key !== key) refuse(path, `Reads the same for ${named(first.values)} and ${named(values)}, but the answers differ`);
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

/** The question with these numbers: texts, key and solution. For a question that `variableErrors` accepts. */
export function fillQuestion(q: VariableQuestion, values: Values): Pick<VariableQuestion, 'stem' | 'answer_key' | 'symbolic_form' | 'solution'> {
  const nums = toNums(values);
  const evaluate = (source: string): Num => {
    const value = parseExpression(source, (name) => values.has(name)).evaluate(nums);
    if (!value) throw new Error('The question is undefined for the drawn numbers');
    return value;
  };
  const both = (text: Record<Locale, string>, tolerance: number): Record<Locale, string> => {
    const write = (locale: Locale) =>
      writeText(text[locale], locale, (source) => {
        const shown = decimal(evaluate(source), tolerance);
        if (shown === undefined) throw new Error('The question cannot show the drawn numbers');
        return shown;
      });
    return { en: write('en'), sv: write('sv') };
  };
  const key = String(q.answer_key);
  return {
    stem: both(q.stem, 0),
    answer_key: q.type === 'numeric' ? keyNumber(evaluate(key)) : substitute(key, values),
    symbolic_form: q.symbolic_form === null ? null : substitute(q.symbolic_form, values),
    solution: q.solution === null ? null : both(q.solution, toleranceOf(q)),
  };
}
