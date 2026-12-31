import type { AdminComponents } from '@qmath/contracts/api';
import { lacksRule, writeRule } from './answer-rules';
import type { PreviewQuestion } from './editor-preview';
import { parseWidgets } from './widgets';

export type CheckLevel = 'ok' | 'warn' | 'bad' | 'info';
export interface Check {
  id: string;
  level: CheckLevel;
  n?: number;
  /** Languages the check is about, as codes. */
  langs?: ('en' | 'sv')[];
}

const blank = (s: string) => s.trim() === '';
const LANGS = ['en', 'sv'] as const;
const check = (id: string, level: CheckLevel, extra: Partial<Check> = {}): Check => ({ id, level, ...extra });

/** Code is not maths: blank it out, keeping the length, before looking for `$`. */
const withoutCode = (s: string) => s.replace(/```[\s\S]*?```|`[^`\n]*`/g, (c) => ' '.repeat(c.length));

/**
 * Counts the `$…$` and `$$…$$` that the renderer turns into formulas, and the `$` that stays plain text (a price, a lone
 * sign, a space inside the pair). Same rules as `packages/render/src/markdown.ts`; a drift only makes the hint wrong.
 */
export function scanMath(text: string): { formulas: number; plain: number } {
  const src = withoutCode(text);
  let formulas = 0;
  let plain = 0;
  for (let i = 0; i < src.length; ) {
    if (src[i] === '\\') {
      i += 2;
      continue;
    }
    if (src[i] !== '$') {
      i += 1;
      continue;
    }
    const delimiter = src.startsWith('$$', i) ? '$$' : '$';
    const inline = delimiter === '$';
    const from = i + delimiter.length;
    let end = /\s/.test(src.charAt(from)) && inline ? -1 : src.indexOf(delimiter, from);
    while (end !== -1 && (src[end - 1] === '\\' || (inline && (/\s/.test(src.charAt(end - 1)) || /\d/.test(src.charAt(end + 1)))))) end = src.indexOf(delimiter, end + 1);
    if (end === -1 || end === from) {
      plain += 1;
      i = from;
    } else {
      formulas += 1;
      i = end + delimiter.length;
    }
  }
  return { formulas, plain };
}

/** `:::question` / `:::formula` blocks that open without a matching closing `:::` line, or with a wrong name. */
function brokenBlocks(text: string): boolean {
  const src = withoutCode(text);
  const opens = (src.match(/^[ \t]*:::[ \t]*(?:formula|question)[ \t]+\S/gm) ?? []).length;
  const closes = (src.match(/^[ \t]*:::[ \t]*$/gm) ?? []).length;
  return opens !== closes || /^[ \t]*:::[ \t]*(?:Formula|Question)\b/m.test(src);
}

export interface LessonInput {
  body: string;
  widgets: string;
  changeNote: string;
  /** Languages that already have a version of this item (this draft's language counts only once saved). */
  saved: readonly ('en' | 'sv')[];
  locale: 'en' | 'sv';
}

/** Checks of a lesson draft, computed from what is in the editor. */
export function lessonChecks({ body, widgets, changeNote, saved, locale }: LessonInput): Check[] {
  const out: Check[] = [];
  out.push(blank(body) ? check('body', 'bad') : check('body', 'ok'));
  const missing = LANGS.filter((l) => l !== locale && !saved.includes(l));
  out.push(missing.length > 0 ? check('bothLangs', 'warn', { langs: [...missing] }) : check('bothLangs', 'ok'));
  const { formulas, plain } = scanMath(body);
  out.push(check('formulas', 'info', { n: formulas }));
  out.push(plain > 0 ? check('plainDollar', 'warn', { n: plain }) : check('plainDollar', 'ok'));
  out.push(brokenBlocks(body) ? check('blocks', 'warn') : check('blocks', 'ok'));
  const parsed = parseWidgets(widgets);
  if (parsed === undefined) out.push(check('widgets', 'bad'));
  else {
    const refs = [...body.matchAll(/\{\{widget:(\d+)\}\}/g)].map((x) => Number(x[1]));
    const bad = refs.filter((n) => n >= parsed.length).length;
    out.push(bad > 0 ? check('widgetRefs', 'bad', { n: bad }) : check('widgets', 'ok', { n: parsed.length }));
  }
  out.push(blank(changeNote) ? check('changeNote', 'warn') : check('changeNote', 'ok'));
  return out;
}

export interface QuestionInput {
  type: string;
  stemEn: string;
  stemSv: string;
  answerKey: string;
  /** Blank without one. */
  rule: string;
  options: string;
  tolerance: string;
  solutionEn: string;
  solutionSv: string;
}

/** Checks of a question draft: both languages, the answer key, options and a solution in each language. */
export function questionChecks(q: QuestionInput): Check[] {
  const out: Check[] = [];
  const stemMissing = LANGS.filter((l) => blank(l === 'en' ? q.stemEn : q.stemSv));
  out.push(stemMissing.length > 0 ? check('stem', 'bad', { langs: [...stemMissing] }) : check('stem', 'ok'));
  out.push(blank(q.answerKey) ? check('answerKey', 'bad') : check('answerKey', 'ok'));
  if (lacksRule({ ...q, answerRule: q.rule })) out.push(check('constant', 'warn'));
  if (q.type === 'mc') {
    const options = q.options.split('\n').filter((o) => !blank(o)).length;
    out.push(options < 2 ? check('options', 'bad', { n: options }) : check('options', 'ok', { n: options }));
  }
  if (q.type === 'numeric') out.push(blank(q.tolerance) ? check('tolerance', 'warn') : check('tolerance', 'ok'));
  const solutionMissing = LANGS.filter((l) => blank(l === 'en' ? q.solutionEn : q.solutionSv));
  out.push(solutionMissing.length > 0 ? check('solution', 'warn', { langs: [...solutionMissing] }) : check('solution', 'ok'));
  const texts = [q.stemEn, q.stemSv, q.solutionEn, q.solutionSv].map(scanMath);
  out.push(check('formulas', 'info', { n: texts.reduce((a, t) => a + t.formulas, 0) }));
  const plain = texts.reduce((a, t) => a + t.plain, 0);
  out.push(plain > 0 ? check('plainDollar', 'warn', { n: plain }) : check('plainDollar', 'ok'));
  return out;
}

export interface TemplateInput {
  titleEn: string;
  titleSv: string;
  questionCount: string;
  types: readonly string[];
  topicIds: readonly string[];
}

/** Checks of an exam template draft. */
export function templateChecks(t: TemplateInput): Check[] {
  const missing = LANGS.filter((l) => blank(l === 'en' ? t.titleEn : t.titleSv));
  const count = Number(t.questionCount);
  return [
    missing.length > 0 ? check('title', 'bad', { langs: [...missing] }) : check('title', 'ok'),
    t.types.length === 0 ? check('types', 'bad') : check('types', 'ok', { n: t.types.length }),
    t.topicIds.length === 0 ? check('topics', 'warn') : check('topics', 'ok', { n: t.topicIds.length }),
    Number.isInteger(count) && count >= 1 ? check('count', 'ok', { n: count }) : check('count', 'bad'),
  ];
}

/** Whether anything blocks review: a check at `bad`. */
export const blocked = (checks: readonly Check[]) => checks.some((c) => c.level === 'bad');

/** Here and not beside the preview: the server-rendered item page calls it, and cannot call into a client file. */
export const previewOfQuestion = (x: AdminComponents['schemas']['Question']): PreviewQuestion => ({
  type: x.type,
  stemEn: x.stem.en,
  stemSv: x.stem.sv,
  answerKey: typeof x.answerKey === 'string' ? x.answerKey : JSON.stringify(x.answerKey),
  rule: x.answerRule === undefined ? '' : writeRule(x.answerRule),
  typicalErrors: (x.typicalErrors ?? []).map(({ answer, feedback }) => ({ answer: String(answer), en: feedback.en, sv: feedback.sv })),
  options: (x.options ?? []).join('\n'),
  tolerance: x.tolerance === undefined ? '' : String(x.tolerance),
  units: x.units ?? '',
  hints: (x.hints ?? []).map((h) => ({ en: h.en, sv: h.sv })),
  solutionEn: x.solution?.en ?? '',
  solutionSv: x.solution?.sv ?? '',
});
