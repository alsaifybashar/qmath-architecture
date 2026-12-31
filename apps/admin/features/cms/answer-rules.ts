import type { AdminComponents } from '@qmath/contracts/api';
import { answerRuleErrors, type RuleProblem } from '@qmath/modules/content/answer-rule';
import { importErrorText, isGrid, symbolicKeyError } from './import-file';

type Question = AdminComponents['schemas']['Question'];
type AnswerRule = NonNullable<Question['answerRule']>;

const en: Record<RuleProblem, string> = {
  ruleForm: 'Write the answer rule as "antiderivative x", with the variable of the integral as one letter (not e), or as "matrix" or "basis".',
  ruleType: 'Only a symbolic question can have an answer rule. Remove the rule.',
  ruleAlone: 'A question with an answer rule cannot have a tolerance, units or a symbolic form. Leave them empty.',
  ruleRandomVariable: '{value} is one of the random numbers. Write the variable of the integral, such as x.',
  ruleNoVariable: 'There is no {value} in the answer key. Write the variable of the integral, or correct the key.',
  ruleNoRandom: 'A question with random numbers cannot have the rule matrix or basis yet. Remove the random numbers or the rule.',
  matrixForm: 'Write a matrix as 1;2|3;4, with ";" between cells and "|" between rows: at most 5 rows and 5 columns, as many cells in every row, and no cell empty.',
  basisNumber: 'In a basis, every cell is a number. "{value}" cannot be read as one. Write for example 1/2, 2*sqrt(3) or pi, with every *, an ordinary minus sign and a 0 before the decimal point.',
  basisDependent: 'The columns of a basis cannot be zero or depend on each other.',
  typicalForm: 'Give 1 to 5 typical errors, each with a text in both languages.',
  typicalType: 'Only a question of type mc, numeric or symbolic can have typical errors. Remove them.',
  typicalNoRandom: 'A question with random numbers cannot have typical errors yet. Remove the random numbers or the typical errors.',
  typicalNumber: 'Write the wrong answer as a number such as 2.5 or -3, with a decimal point and without the unit, not "{value}".',
  typicalText: 'Write the wrong answer, with at most 500 characters.',
  typicalOption: '"{value}" is not one of the options. Copy a wrong option exactly.',
  typicalIsKey: 'This is the answer key, so it is never wrong. Write a wrong answer.',
};

const sv: Record<RuleProblem, string> = {
  ruleForm: 'Skriv svarsregeln som "antiderivative x", med integralens variabel som en bokstav (inte e), eller som "matrix" eller "basis".',
  ruleType: 'Bara en symbolisk fråga kan ha en svarsregel. Ta bort regeln.',
  ruleAlone: 'En fråga med svarsregel kan inte ha tolerans, enheter eller symbolisk form. Lämna dem tomma.',
  ruleRandomVariable: '{value} är ett av slumptalen. Skriv integralens variabel, till exempel x.',
  ruleNoVariable: 'Det finns inget {value} i facit. Skriv integralens variabel, eller rätta facit.',
  ruleNoRandom: 'En fråga med slumptal kan inte ha regeln matrix eller basis än. Ta bort slumptalen eller regeln.',
  matrixForm: 'Skriv en matris som 1;2|3;4, med ";" mellan celler och "|" mellan rader: högst 5 rader och 5 kolumner, lika många celler i varje rad och ingen tom cell.',
  basisNumber: 'I en bas är varje cell ett tal. "{value}" går inte att läsa som ett. Skriv till exempel 1/2, 2*sqrt(3) eller pi, med varje *, ett vanligt minustecken och en nolla före decimalpunkten.',
  basisDependent: 'Kolumnerna i en bas får inte vara noll eller bero på varandra.',
  typicalForm: 'Ange 1 till 5 typiska fel, vart och ett med en text på båda språken.',
  typicalType: 'Bara en fråga av typen mc, numeric eller symbolic kan ha typiska fel. Ta bort dem.',
  typicalNoRandom: 'En fråga med slumptal kan inte ha typiska fel än. Ta bort slumptalen eller de typiska felen.',
  typicalNumber: 'Skriv det felaktiga svaret som ett tal, till exempel 2.5 eller -3, med decimalpunkt och utan enhet, inte "{value}".',
  typicalText: 'Skriv det felaktiga svaret, med högst 500 tecken.',
  typicalOption: '"{value}" är inte ett av svarsalternativen. Kopiera ett felaktigt alternativ exakt.',
  typicalIsKey: 'Det här är facit, så det är aldrig fel. Skriv ett felaktigt svar.',
};

export type RuledQuestion = Pick<Question, 'type' | 'answerKey' | 'answerRule' | 'typicalErrors' | 'options' | 'variables' | 'symbolicForm'>;

export const writeRule = (rule: AnswerRule): string => [rule.kind, rule.variable].filter(Boolean).join(' ');

/**
 * What is wrong with the answer rule, the typical errors and the key of a matrix or basis, by contract path: content's own
 * checks, and per formula what the grader cannot read. Tolerance and units of a symbolic question, and the texts, are checked elsewhere.
 */
export function ruleErrors(lang: 'en' | 'sv', q: RuledQuestion): { path: string; text: string }[] {
  const found = answerRuleErrors({
    type: q.type, answer_key: q.answerKey, options: q.options, variables: q.variables, symbolic_form: q.symbolicForm ?? null, tolerance: null, units: null, answer_rule: q.answerRule,
    typical_errors: q.typicalErrors?.map(({ answer }) => ({ answer, feedback: { en: '-', sv: '-' } })),
  }).map(({ path, problem, value }) => ({ path, text: { en, sv }[lang][problem].replace('{value}', () => value ?? '') }));
  if (q.type !== 'symbolic') return found;
  const formulas = [...(isGrid(q.answerRule) ? [['answerKey', q.answerKey] as const] : []), ...(q.typicalErrors ?? []).map(({ answer }, i) => [`typicalErrors.${i}.answer`, answer] as const)];
  const unreadable = formulas.flatMap(([path, formula]) => {
    if (found.some((e) => e.path === path)) return [];
    const [error] = (isGrid(q.answerRule) ? String(formula).split(/[;|]/) : [String(formula)]).flatMap((part) => symbolicKeyError(part.trim()) ?? []);
    return error ? [{ path, text: importErrorText(lang, error) }] : [];
  });
  return [...found, ...unreadable];
}

/** The constant C is a term of the key, but without a rule only that key and that letter are right. */
export const lacksRule = (q: { type: string; answerKey: unknown; answerRule?: unknown }): boolean =>
  q.type === 'symbolic' && !q.answerRule && /(?:^|[+-])\s*C\s*(?:$|[+-])/.test(String(q.answerKey));

const NUMBER = String.raw`\d+(?:[.,]\d+)?(?![\d.,eE])`;
const LETTER = String.raw`(?:pi|[a-zA-Z])(?![a-zA-Z\d])|π`;
const FACTOR = String.raw`(?:${NUMBER}|${LETTER}|sqrt\((?:${NUMBER}|${LETTER})\))(?:\^\d+(?!\d)|[²³])?`;
const CELL = new RegExp(String.raw`^([-−]?)\s*(${FACTOR}(?:\s*(?:[*·]\s*)?${FACTOR})*)(?:\s*/\s*(${FACTOR}))?$`);
const AS_TEXT: Record<string, string> = { '\\': '\\textbackslash ', '^': '\\textasciicircum ', '~': '\\textasciitilde ' };

// shortcut: other cells, such as sums and cos(x), stand in the matrix as typed; draw them when the student app's reader is in a package.
function cellTex(cell: string): string {
  const [, sign, top, bottom] = CELL.exec(cell) ?? [];
  if (top === undefined) return `\\texttt{${cell.replace(/[\\^~{}$&#%_]/g, (c) => AS_TEXT[c] ?? `\\${c}`)}}`;
  const tex = (part: string) =>
    part.replace(/sqrt\(([^)]*)\)/g, '\\sqrt{$1}').replace(/\^(\d+)/g, '^{$1}').replace(/²/g, '^{2}').replace(/³/g, '^{3}').replace(/pi|π/g, '\\pi ').replace(/[*·]/g, '\\cdot ').replaceAll(',', '{,}');
  return `${sign === '' ? '' : '-'}${bottom === undefined ? tex(top) : `\\frac{${tex(top)}}{${tex(bottom)}}`}`;
}

/** A matrix or basis key as maths, for the previews. */
export const matrixMarkdown = (key: string): string =>
  `$$\\begin{pmatrix}${key.split('|').map((row) => row.split(';').map((cell) => cellTex(cell.trim())).join(' & ')).join(' \\\\ ')}\\end{pmatrix}$$`;
