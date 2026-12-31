'use client';

import type { AdminComponents } from '@qmath/contracts/api';
import { LessonBody } from '@qmath/render';
import type { QuestionExample } from '@qmath/modules/content/admin';
import Link from 'next/link';
import { startTransition, useActionState, useDeferredValue, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { saveDraft, saveQuestion, saveTemplate, type QuestionState, type SaveState } from './actions';
import { writeRule } from './answer-rules';
import { errorText, fieldName, formField, HINT_FIELDS, placeholderText, TYPICAL_FIELDS, type HintField, type TypicalField } from './error-text';
import { lessonChecks, questionChecks, templateChecks } from './editor-checks';
import type { EditorMessages } from './editor-messages';
import { ChecksPanel, ItemHead } from './editor-panels';
import { QuestionPreview, StudentFrame, type PreviewQuestion } from './editor-preview';
import { Examples, StudentText } from './examples';
import type { CmsMessages } from './messages';
import { QUESTION_TYPES as TEMPLATE_TYPES, TEMPLATE_MAX_MINUTES, type TemplateDraft } from './template';
import { parseWidgets } from './widgets';

export interface Draft {
  locale: 'en' | 'sv';
  body: string;
  widgets: string;
  tutorMode: string;
  changeNote: string;
}

/**
 * React resets a form after its `action`, so a refused save would empty the uncontrolled fields and put a select back to
 * its first option. Submitting the data ourselves keeps every field; `action` still serves a page without JavaScript.
 */
const keepFields = (save: (data: FormData) => void) => (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  // With the pressed button, whose name tells "Show examples" from a save.
  const data = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
  startTransition(() => save(data));
};

/**
 * Why the save was refused: each refused field, with the route's reason (in English) when it gave one. `id` gives each
 * reason the ID `<id>-<index>`, for the field it belongs to.
 */
export function SaveError({ state, m, id }: { state: SaveState; m: CmsMessages; id?: string }) {
  if (state.error === undefined) return null;
  return (
    <div role="alert" className="qo-error">
      <p>
        {state.tooLongBy === undefined ? errorText(m, state.error) : `${m.lessonTooLong} ${state.tooLongBy}`}
        {state.ref === undefined ? null : (
          <>
            {' '}
            {m.auditRef} <code>{state.ref}</code>
          </>
        )}
      </p>
      {state.tooLongBy !== undefined || state.errors === undefined ? null : (
        <ul>
          {state.errors.map((e, i) => (
            <li key={i} id={id === undefined ? undefined : `${id}-${i}`}>
              {fieldName(m, e.path)}
              {e.placeholder !== undefined ? `: ${placeholderText(m, e.placeholder)}` : e.message === undefined ? null : <span lang="en">: {e.message}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** What the item page hands the editor: the header pieces that need the editor's state, and the panels beside it. */
export interface ItemChrome {
  crumb: ReactNode;
  title: ReactNode;
  badge: ReactNode;
  savedNote: ReactNode;
  /** The Submit for review form, a server-rendered workflow form. */
  submit: ReactNode;
  /** Path and versions, server-rendered. */
  aside: ReactNode;
  /** Under the header: results, alerts, a saved version's preview. */
  notices: ReactNode;
  /** Languages that already have a version. */
  saved: readonly ('en' | 'sv')[];
}

/**
 * The bilingual editor: one locale per version, Markdown with LaTeX and widgets, rendered live by `@qmath/render` exactly
 * as students see it. Every field is controlled, so a refused save keeps the text. Its header holds the language switch,
 * Save draft and, as the one main action, Submit for review.
 */
export function Editor({ itemId, initial, m, em, chrome }: { itemId: string; initial: Draft; m: CmsMessages; em: EditorMessages; chrome: ItemChrome }) {
  const [draft, setDraft] = useState(initial);
  const [state, save, saving] = useActionState<SaveState, FormData>(saveDraft, {});
  const body = useDeferredValue(draft.body);
  const widgetsText = useDeferredValue(draft.widgets);
  const widgets = useMemo(() => parseWidgets(widgetsText), [widgetsText]);
  const set = (key: keyof Draft) => (e: { target: { value: string } }) => setDraft((d) => ({ ...d, [key]: e.target.value }));
  const dirty = draft.body !== initial.body || draft.widgets !== initial.widgets || draft.tutorMode !== initial.tutorMode || draft.locale !== initial.locale;
  const checks = useMemo(() => lessonChecks({ body: draft.body, widgets: draft.widgets, changeNote: draft.changeNote, saved: chrome.saved, locale: draft.locale }), [draft, chrome.saved]);

  return (
    <>
      <ItemHead
        crumb={chrome.crumb}
        title={chrome.title}
        badge={chrome.badge}
        note={dirty ? <><span aria-hidden="true">! </span>{em.unsavedChanges}</> : chrome.savedNote}
        actions={
          <>
            <div role="group" aria-label={em.language} className="qe-seg">
              {(['en', 'sv'] as const).map((l) => (
                <button key={l} type="button" aria-pressed={draft.locale === l} onClick={() => setDraft((d) => ({ ...d, locale: l }))}>
                  {m.locales[l]}
                </button>
              ))}
            </div>
            <button type="submit" form="qe-draft" disabled={saving}>
              {saving ? em.savingDraft : em.saveDraft}
            </button>
            <div className="qe-primary" title={em.submitHint}>
              {chrome.submit}
            </div>
          </>
        }
      />
      {chrome.notices}
      <div className="qe-grid">
        <form id="qe-draft" action={save} onSubmit={keepFields(save)} className="qo-form qc-fields qe-card" aria-label={em.editorPane}>
          <input type="hidden" name="itemId" value={itemId} />
          <input type="hidden" name="locale" value={draft.locale} />
          <label>
            {m.body}
            <textarea name="body" value={draft.body} onChange={set('body')} rows={18} maxLength={200_000} spellCheck lang={draft.locale} />
          </label>
          <label>
            {m.widgets}
            <textarea
              name="widgets"
              value={draft.widgets}
              onChange={set('widgets')}
              rows={6}
              spellCheck={false}
              aria-invalid={widgets === undefined}
              aria-describedby="qc-widgets-error"
            />
          </label>
          <p id="qc-widgets-error" className="qo-error" role="status">
            {widgets === undefined ? m.widgetsInvalid : ''}
          </p>
          <label>
            {m.tutorMode}
            <select name="tutorMode" value={draft.tutorMode} onChange={set('tutorMode')}>
              {Object.entries(m.tutorModes).map(([value, text]) => (
                <option key={value} value={value}>
                  {text}
                </option>
              ))}
            </select>
          </label>
          <label>
            {m.changeNote}
            <input name="changeNote" value={draft.changeNote} onChange={set('changeNote')} required maxLength={500} />
          </label>
          <SaveError state={state} m={m} />
        </form>
        <StudentFrame label={em.studentPreview} lang={draft.locale} em={em}>
          <LessonBody markdown={body} widgets={widgets ?? []} locale={draft.locale} preview />
        </StudentFrame>
      </div>
      <div className="qe-side">
        <ChecksPanel checks={checks} em={em} names={m.locales} />
        {chrome.aside}
      </div>
    </>
  );
}

type Topic = AdminComponents['schemas']['CmsTopic'];

/** The topics of the course by name. A selected ID the course does not have stays visible, so the editor can untick it. */
function TopicPicker({ topics, selected, legend, m }: { topics: Topic[]; selected: readonly string[]; legend: string; m: CmsMessages }) {
  const unknown = selected.filter((id) => !topics.some((t) => t.topicId === id));
  return (
    <fieldset>
      <legend>{legend}</legend>
      <input type="hidden" name="topicPicker" value="1" />
      {topics.map((t) => (
        <label key={t.topicId}>
          <span>
            <input type="checkbox" name="topicIds" value={t.topicId} defaultChecked={selected.includes(t.topicId)} /> <span lang="en">{t.title.en}</span> /{' '}
            <span lang="sv">{t.title.sv}</span>
          </span>
        </label>
      ))}
      {unknown.map((id) => (
        <label key={id}>
          <span>
            <input type="checkbox" name="topicIds" value={id} defaultChecked /> <code>{id}</code> ({m.unknownTopic})
          </span>
        </label>
      ))}
      {topics.length > 0 ? null : (
        <p>
          {m.noTopics} <Link href="/content">{m.courses}</Link>
        </p>
      )}
    </fieldset>
  );
}

/** What the question editor starts from: a saved question, or a blank one to create under a course. */
export interface QuestionDraft extends Record<HintField | TypicalField, string> {
  type: string;
  stemEn: string;
  stemSv: string;
  answerKey: string;
  /** The kind of answer rule, blank without one, and the variable of an antiderivative. */
  rule: string;
  ruleVariable: string;
  /** One random number per line (variables-text.ts). */
  variables: string;
  /** One mc option per line. */
  options: string;
  tolerance: string;
  units: string;
  symbolicForm: string;
  rubric: string;
  solutionEn: string;
  solutionSv: string;
  difficulty: string;
}

const QUESTION_TYPES = ['mc', 'tf', 'numeric', 'symbolic', 'aiGraded'];

/**
 * A question with its answer key and step-by-step solution (ADR-0045, ADR-0047). Created under `courseId` as an exam
 * question, or as an exercise of `lessonId` (ADR-0049), or saved as the next version of `questionId`, which writes the
 * versions of every item it backs in both languages at the same number; `exercise` offers moving its exercise. `topics`
 * are the course's, `topicIds` the question's; without `topics` a save leaves them as they are. The solutions are rendered live as students will see them on the review.
 * `saved` holds the examples of the saved question, until the first press of a button.
 */
export function QuestionEditor({
  courseId,
  questionId,
  lessonId,
  exercise = false,
  topics,
  topicIds = [],
  initial,
  saved,
  m,
  em,
}: {
  courseId?: string;
  questionId?: string;
  lessonId?: string;
  exercise?: boolean;
  topics?: Topic[] | undefined;
  topicIds?: string[] | undefined;
  initial: QuestionDraft;
  saved?: { version: number; examples: QuestionExample[] } | undefined;
  m: CmsMessages;
  em: EditorMessages;
}) {
  const [draft, setDraft] = useState(initial);
  const [first] = useState<QuestionState>(saved === undefined ? {} : { examples: saved.examples });
  const [state, save, saving] = useActionState<QuestionState, FormData>(saveQuestion, first);
  const refusal = useRef<HTMLDivElement>(null);
  const examples = useRef<HTMLElement>(null);
  useEffect(() => {
    if (state !== first) (refusal.current ?? examples.current)?.focus();
  }, [state, first]);
  const random = ['numeric', 'symbolic'].includes(draft.type);
  const hasTypical = random || draft.type === 'mc';
  /** Ties a field to its refusals, and to its `hint`. */
  const describe = (name: keyof QuestionDraft | 'lessonId' | 'position', hint?: string) => {
    const refusals = (state.errors ?? []).flatMap((e, i) => (formField(e) === name ? [`qc-refusal-${i}`] : []));
    const ids = [...(hint === undefined ? [] : [hint]), ...refusals].join(' ');
    return { ...(refusals.length === 0 ? {} : { 'aria-invalid': true }), ...(ids === '' ? {} : { 'aria-describedby': ids }) };
  };
  const shown = useDeferredValue(draft);
  const set = (key: keyof QuestionDraft) => (e: { target: { value: string } }) => setDraft((d) => ({ ...d, [key]: e.target.value }));
  const text = (key: keyof QuestionDraft, label: string, maxLength: number) => (
    <label>
      {label}
      <input name={key} value={draft[key]} onChange={set(key)} maxLength={maxLength} spellCheck={false} {...describe(key)} />
    </label>
  );
  /** A long text, with its live preview beside it. */
  const editor = (key: keyof QuestionDraft, label: string, l: 'en' | 'sv', rows: number, maxLength: number) => (
    <div key={key} className="qc-editor">
      <label className="qc-fields">
        {label}
        <textarea name={key} value={draft[key]} onChange={set(key)} rows={rows} maxLength={maxLength} spellCheck lang={l} {...describe(key)} />
      </label>
      <section aria-label={`${m.livePreview}: ${label}`} className="qc-preview" lang={l}>
        <StudentText text={shown[key]} />
      </section>
    </div>
  );

  const view: PreviewQuestion = {
    type: draft.type,
    stemEn: shown.stemEn,
    stemSv: shown.stemSv,
    answerKey: shown.answerKey,
    rule: draft.type !== 'symbolic' || draft.rule === '' ? '' : writeRule({ kind: draft.rule as 'matrix', ...(draft.rule === 'antiderivative' ? { variable: draft.ruleVariable } : {}) }),
    typicalErrors: !hasTypical ? [] : TYPICAL_FIELDS.map((f) => ({ answer: shown[f.answer], en: shown[f.en], sv: shown[f.sv] })).filter((e) => Object.values(e).some((s) => s.trim() !== '')),
    options: shown.options,
    tolerance: draft.tolerance,
    units: draft.units,
    hints: HINT_FIELDS.map((h) => ({ en: shown[h.en], sv: shown[h.sv] })),
    solutionEn: shown.solutionEn,
    solutionSv: shown.solutionSv,
  };
  const checks = questionChecks(draft);

  return (
    <div className="qe-split">
    <form action={save} onSubmit={keepFields(save)} className="qo-form">
      {courseId === undefined ? null : <input type="hidden" name="courseId" value={courseId} />}
      {questionId === undefined ? null : <input type="hidden" name="questionId" value={questionId} />}
      <label>
        {m.questionType}
        <select name="type" value={draft.type} onChange={set('type')} disabled={questionId !== undefined}>
          {QUESTION_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </label>
      {questionId === undefined ? null : <input type="hidden" name="type" value={draft.type} />}
      {(['en', 'sv'] as const).map((l) => (
        <label key={l}>
          {l === 'en' ? m.stemEn : m.stemSv}
          <textarea name={l === 'en' ? 'stemEn' : 'stemSv'} value={l === 'en' ? draft.stemEn : draft.stemSv} onChange={set(l === 'en' ? 'stemEn' : 'stemSv')} rows={3} required lang={l} {...describe(l === 'en' ? 'stemEn' : 'stemSv')} />
        </label>
      ))}
      <label>
        {m.answerKey}
        <input name="answerKey" value={draft.answerKey} onChange={set('answerKey')} required spellCheck={false} {...describe('answerKey')} />
      </label>
      <input type="hidden" name="ruleShown" value="1" />
      {draft.type !== 'symbolic' ? null : (
        <>
          <label>
            {m.answerRule}
            <select name="rule" value={draft.rule} onChange={set('rule')} {...describe('rule', 'qc-rule-hint')}>
              {Object.entries(m.answerRules).map(([kind, label]) => (
                <option key={kind} value={kind}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <p id="qc-rule-hint" className="qa-muted">
            {m.answerRuleHint}
          </p>
          {draft.rule === 'antiderivative' ? text('ruleVariable', m.ruleVariable, 1) : null}
        </>
      )}
      {!random ? null : (
        <>
          <label>
            {m.variables}
            <textarea name="variables" value={draft.variables} onChange={set('variables')} rows={3} spellCheck={false} {...describe('variables', 'qc-variables-hint')} />
          </label>
          <p id="qc-variables-hint" className="qa-muted">
            {m.variablesHint}
          </p>
        </>
      )}
      {draft.type !== 'mc' ? null : (
        <label>
          {m.options}
          <textarea name="options" value={draft.options} onChange={set('options')} rows={4} required spellCheck={false} {...describe('options')} />
        </label>
      )}
      {text('tolerance', m.tolerance, 32)}
      {text('units', m.units, 32)}
      {text('symbolicForm', m.symbolicForm, 500)}
      <label>
        {m.rubric}
        <textarea name="rubric" value={draft.rubric} onChange={set('rubric')} rows={3} spellCheck={false} {...describe('rubric')} />
      </label>
      {lessonId === undefined && !exercise ? null : (
        <>
          <label>
            {m.lessonId}
            <input name="lessonId" defaultValue={lessonId} required={lessonId !== undefined} pattern="[0-9A-HJKMNP-TV-Z]{26}" maxLength={26} spellCheck={false} {...describe('lessonId')} />
          </label>
          <label>
            {m.position}
            <input name="position" inputMode="numeric" pattern="[0-9]{1,9}" maxLength={9} {...describe('position')} />
          </label>
        </>
      )}
      <input type="hidden" name="levelShown" value="1" />
      {lessonId === undefined && !exercise ? null : (
        <>
          <label>
            {m.difficulty}
            <select name="difficulty" value={draft.difficulty} onChange={set('difficulty')} {...describe('difficulty', 'qc-difficulty-hint')}>
              {Object.entries(m.difficultyLevels).map(([level, label]) => (
                <option key={level} value={level}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <p id="qc-difficulty-hint" className="qa-muted">
            {m.difficultyHint}
          </p>
        </>
      )}
      {topics === undefined ? null : <TopicPicker topics={topics} selected={topicIds} legend={m.topicIds} m={m} />}
      {courseId === undefined ? null : (
        <label>
          <input type="checkbox" name="premium" value="true" /> {m.premiumQuestion}
        </label>
      )}
      <details open={HINT_FIELDS.some((h) => initial[h.en] !== '' || initial[h.sv] !== '')}>
        <summary>{m.hints}</summary>
        <p className="qa-muted">{m.hintsHint}</p>
        {HINT_FIELDS.flatMap((h) => (['en', 'sv'] as const).map((l) => editor(h[l], `${m.hint} ${h.n} (${m.locales[l]})`, l, 3, 2000)))}
      </details>
      {!hasTypical ? null : (
        <details open={TYPICAL_FIELDS.some((f) => initial[f.answer] !== '' || initial[f.en] !== '' || initial[f.sv] !== '')}>
          <summary>{m.typicalErrors}</summary>
          <p className="qa-muted">{m.typicalErrorsHint}</p>
          {TYPICAL_FIELDS.map((f) => (
            <div key={f.n} role="group" aria-label={`${m.typicalError} ${f.n}`} className="qc-fields">
              {text(f.answer, `${m.typicalError} ${f.n}: ${m.typicalWrong}`, 500)}
              {(['en', 'sv'] as const).map((l) => editor(f[l], `${m.typicalError} ${f.n} (${m.locales[l]})`, l, 2, 500))}
            </div>
          ))}
        </details>
      )}
      <p className="qa-muted">{m.solutionHint}</p>
      {editor('solutionEn', m.solutionEn, 'en', 12, 20_000)}
      {editor('solutionSv', m.solutionSv, 'sv', 12, 20_000)}
      {state.error === undefined ? null : (
        <div ref={refusal} tabIndex={-1}>
          <SaveError state={state} m={m} id="qc-refusal" />
        </div>
      )}
      <button type="submit" disabled={saving}>
        {saving ? m.saving : m.saveQuestion}
      </button>
      {!random ? null : (
        <button type="submit" name="intent" value="examples" disabled={saving}>
          {m.showExamples}
        </button>
      )}
      {state.examples === undefined || state.examples.length === 0 ? null : (
        <Examples ref={examples} examples={state.examples} {...(state === first && saved !== undefined ? { version: saved.version } : {})} m={m} />
      )}
    </form>
    <div className="qe-aside">
      <ChecksPanel checks={checks} em={em} names={m.locales} />
      <QuestionPreview q={view} em={em} title={em.previewQuestion} />
    </div>
    </div>
  );
}

/**
 * An exam template of `courseId`: created, or with `templateId` saved as its next version (ADR-0045).
 */
export function TemplateEditor({ courseId, templateId, topics, initial, m, em }: { courseId: string; templateId?: string; topics: Topic[]; initial: TemplateDraft; m: CmsMessages; em: EditorMessages }) {
  const [draft, setDraft] = useState(initial);
  const [state, save, saving] = useActionState<SaveState, FormData>(saveTemplate, {});
  const set = (key: keyof TemplateDraft) => (e: { target: { value: string } }) => setDraft((d) => ({ ...d, [key]: e.target.value }));
  const toggle = (t: string) => setDraft((d) => ({ ...d, types: d.types.includes(t) ? d.types.filter((x) => x !== t) : [...d.types, t] }));

  return (
    <div className="qe-split">
    <form action={save} onSubmit={keepFields(save)} className="qo-form">
      <input type="hidden" name="courseId" value={courseId} />
      {templateId === undefined ? null : <input type="hidden" name="templateId" value={templateId} />}
      {templateId === undefined ? null : <p className="qa-muted">{m.editTemplateHint}</p>}
      <label>
        {m.titleEn}
        <input name="titleEn" value={draft.titleEn} onChange={set('titleEn')} required maxLength={200} lang="en" />
      </label>
      <label>
        {m.titleSv}
        <input name="titleSv" value={draft.titleSv} onChange={set('titleSv')} required maxLength={200} lang="sv" />
      </label>
      <label>
        {m.minutes}
        <input name="minutes" type="number" min={1} max={TEMPLATE_MAX_MINUTES} step={1} value={draft.minutes} onChange={set('minutes')} required aria-describedby="qc-minutes-hint" />
      </label>
      <p id="qc-minutes-hint" className="qa-muted">
        {m.minutesHint}
      </p>
      <label>
        {m.questionCount}
        <input name="questionCount" type="number" min={1} max={100} step={1} value={draft.questionCount} onChange={set('questionCount')} required aria-describedby="qc-count-hint" />
      </label>
      <p id="qc-count-hint" className="qa-muted">
        {m.templateNote}
      </p>
      <label>
        {m.passPercent}
        <input name="passPercent" type="number" min={0.01} max={100} step={0.01} value={draft.passPercent} onChange={set('passPercent')} required />
      </label>
      <TopicPicker topics={topics} selected={draft.topicIds} legend={m.topicIdsTemplate} m={m} />
      <fieldset>
        <legend>{m.questionTypes}</legend>
        {TEMPLATE_TYPES.map((t) => (
          <label key={t}>
            <input type="checkbox" name="types" value={t} checked={draft.types.includes(t)} onChange={() => toggle(t)} /> {m.typeNames[t] ?? t}
          </label>
        ))}
      </fieldset>
      <label>
        <input type="checkbox" name="premium" value="true" checked={draft.premium} onChange={(e) => setDraft((d) => ({ ...d, premium: e.target.checked }))} /> {m.premium}
      </label>
      <SaveError state={state} m={m} />
      <button type="submit" disabled={saving}>
        {saving ? m.saving : templateId === undefined ? m.saveTemplate : m.saveTemplateVersion}
      </button>
    </form>
    <div className="qe-aside">
      <ChecksPanel checks={templateChecks(draft)} em={em} names={m.locales} />
    </div>
    </div>
  );
}
