import type { AdminComponents } from '@qmath/contracts/api';
import type { CmsMessages } from './messages';

type Item = AdminComponents['schemas']['CmsItem'];

// Apart from messages.ts, which reads the request headers, so the client editors can use them too.

export const errorText = (m: CmsMessages, code: string): string => (Object.hasOwn(m.errors, code) ? (m.errors[code] as string) : m.failed);

/** `hints[0].en`, as the check for unsafe markup writes it, is `hints.0.en`. */
const dotted = (path: string) => path.replace(/\[(\d+)\]/g, '.$1');

/** The fields of the typical errors in the question form, in order: the wrong answer, and its text in each language. */
export const TYPICAL_FIELDS = ([1, 2, 3, 4, 5] as const).map((n) => ({ n, answer: `typical${n}` as const, en: `typicalEn${n}` as const, sv: `typicalSv${n}` as const }));
type TypicalFields = (typeof TYPICAL_FIELDS)[number];
export type TypicalField = TypicalFields['answer' | 'en' | 'sv'];

/** The form's word for a refused contract path such as `options.3` or `solution.sv`; an unknown path stays as it is. */
export function fieldName(m: CmsMessages, path: string): string {
  const [first = '', second = '', third] = dotted(path).split('.');
  if (first === 'typicalErrors' && second !== '') {
    const lang = dotted(path).split('.')[3];
    return `${m.typicalError} ${Number(second) + 1}${third === 'feedback' && lang !== undefined ? ` (${m.locales[lang] ?? lang})` : ''}`;
  }
  const key = [dotted(path), `${first}.${second}`, first].find((k) => Object.hasOwn(m.fieldNames, k));
  return key === undefined ? path : (m.fieldNames[key] as string);
}

/** Why a `{{a}}` without random numbers is refused, and both ways out. */
export const placeholderText = (m: CmsMessages, placeholder: string): string => `${placeholder} ${m.placeholderUnfilled} ${placeholder.slice(1, -1)}`;

const FORM_FIELDS: Record<string, string> = { 'stem.en': 'stemEn', 'stem.sv': 'stemSv', 'solution.en': 'solutionEn', 'solution.sv': 'solutionSv', answerRule: 'rule' };

const HINTS = [1, 2, 3] as const;
export type HintField = `hint${'En' | 'Sv'}${(typeof HINTS)[number]}`;
/** The hint fields of the question form, in order. */
export const HINT_FIELDS = HINTS.map((n) => ({ n, en: `hintEn${n}` as const, sv: `hintSv${n}` as const }));
for (const { n, en, sv } of HINT_FIELDS) Object.assign(FORM_FIELDS, { [`hints.${n - 1}.en`]: en, [`hints.${n - 1}.sv`]: sv });

for (const { n, answer, en, sv } of TYPICAL_FIELDS) Object.assign(FORM_FIELDS, { [`typicalErrors.${n - 1}.answer`]: answer, [`typicalErrors.${n - 1}.feedback.en`]: en, [`typicalErrors.${n - 1}.feedback.sv`]: sv });

/** The form field that a refusal belongs to: named by the action, else read from the contract path. */
export const formField = (e: { path: string; field?: string }): string => e.field ?? FORM_FIELDS[dotted(e.path)] ?? (e.path.split('.')[0] as string);

/** The `?missing=` a refused publish redirects back with, as the editor's words; unknown names are dropped. */
export const missingText = (m: CmsMessages, missing: string | undefined): string[] =>
  (missing ?? '').split(',').flatMap((k) => (Object.hasOwn(m.missingNames, k) ? [m.missingNames[k] as string] : []));

/** Where a publish stands, with the reason when it failed. */
export function publishText(m: CmsMessages, job: NonNullable<Item['publishJob']>): string {
  if (job.status === 'succeeded') return m.jobDone;
  if (job.status !== 'failed') return m.jobRunning;
  const reason = m.publishErrors[Object.hasOwn(m.publishErrors, job.error ?? '') ? (job.error as string) : 'PUBLISH_ERROR'];
  return `${m.jobFailed} ${reason}`;
}

/** Why one version of a batch was refused. */
export function batchReason(m: CmsMessages, code: string | undefined, missing: readonly string[] | undefined, step: string | undefined): string {
  if (missing !== undefined && missing.length > 0) return `${m.missingTitle} ${missingText(m, missing.join(',')).join(', ')}.`;
  if (code === 'WAITING') return m.batch.waiting;
  if (code === 'CONFLICT' && step === 'publish') return m.batch.publishConflict;
  return errorText(m, code ?? '');
}

/** An item by its title, else the start of its question, else its ID. */
export const entryTitle = (e: { itemId: string; title?: { en: string; sv: string } }): string =>
  e.title === undefined || (e.title.en === '' && e.title.sv === '') ? e.itemId : `${e.title.en} / ${e.title.sv}`;
