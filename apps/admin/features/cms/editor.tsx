'use client';

import type { AdminComponents } from '@qmath/contracts/api';
import { LessonBody } from '@qmath/render';
import Link from 'next/link';
import { startTransition, useActionState, useDeferredValue, useMemo, useState, useTransition, type FormEvent } from 'react';
import { requestUpload, saveDraft, saveQuestion, saveTemplate, type SaveState } from './actions';
import { errorText, fieldName } from './error-text';
import type { CmsMessages } from './messages';
import { QUESTION_TYPES as TEMPLATE_TYPES, TEMPLATE_MAX_MINUTES, type TemplateDraft } from './template';
import { ASSET_MAX_BYTES, ASSET_TYPES, parseWidgets } from './widgets';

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
  const data = new FormData(e.currentTarget);
  startTransition(() => save(data));
};

/** Why the save was refused: each refused field, with the route's reason (in English) when it gave one. */
export function SaveError({ state, m }: { state: SaveState; m: CmsMessages }) {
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
            <li key={i}>
              {fieldName(m, e.path)}
              {e.message === undefined ? null : <span lang="en">: {e.message}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * The bilingual editor: one locale per version, Markdown with LaTeX and widgets, rendered live by `@qmath/render` exactly
 * as students see it. Every field is controlled, so a refused save keeps the text.
 */
export function Editor({ itemId, initial, m }: { itemId: string; initial: Draft; m: CmsMessages }) {
  const [draft, setDraft] = useState(initial);
  const [state, save, saving] = useActionState<SaveState, FormData>(saveDraft, {});
  const body = useDeferredValue(draft.body);
  const widgetsText = useDeferredValue(draft.widgets);
  const widgets = useMemo(() => parseWidgets(widgetsText), [widgetsText]);
  const set = (key: keyof Draft) => (e: { target: { value: string } }) => setDraft((d) => ({ ...d, [key]: e.target.value }));

  return (
    <div className="qc-editor">
      <form action={save} onSubmit={keepFields(save)} className="qo-form qc-fields">
        <input type="hidden" name="itemId" value={itemId} />
        <label>
          {m.locale}
          <select name="locale" value={draft.locale} onChange={set('locale')}>
            <option value="en">{m.locales['en']}</option>
            <option value="sv">{m.locales['sv']}</option>
          </select>
        </label>
        <label>
          {m.body}
          <textarea name="body" value={draft.body} onChange={set('body')} rows={18} maxLength={200_000} spellCheck />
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
        <button type="submit" disabled={saving}>
          {saving ? m.saving : m.save}
        </button>
      </form>
      <section aria-labelledby="qc-live" className="qc-preview" lang={draft.locale}>
        <h3 id="qc-live">{m.livePreview}</h3>
        <LessonBody markdown={body} widgets={widgets ?? []} locale={draft.locale} preview />
      </section>
    </div>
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
export interface QuestionDraft {
  type: string;
  stemEn: string;
  stemSv: string;
  answerKey: string;
  /** One mc option per line. */
  options: string;
  tolerance: string;
  units: string;
  symbolicForm: string;
  rubric: string;
  solutionEn: string;
  solutionSv: string;
}

const QUESTION_TYPES = ['mc', 'tf', 'numeric', 'symbolic', 'aiGraded'];

/**
 * A question with its answer key and step-by-step solution (ADR-0045, ADR-0047). Created under `courseId` as an exam
 * question, or as an exercise of `lessonId` (ADR-0049), or saved as the next version of `questionId`, which writes the
 * versions of every item it backs in both languages at the same number; `exercise` offers moving its exercise. `topics`
 * are the course's, `topicIds` the question's; without `topics` a save leaves them as they are. The solutions are rendered live as students will see them on the review.
 */
export function QuestionEditor({
  courseId,
  questionId,
  lessonId,
  exercise = false,
  topics,
  topicIds = [],
  initial,
  m,
}: {
  courseId?: string;
  questionId?: string;
  lessonId?: string;
  exercise?: boolean;
  topics?: Topic[] | undefined;
  topicIds?: string[] | undefined;
  initial: QuestionDraft;
  m: CmsMessages;
}) {
  const [draft, setDraft] = useState(initial);
  const [state, save, saving] = useActionState<SaveState, FormData>(saveQuestion, {});
  const shown = useDeferredValue(draft);
  const set = (key: keyof QuestionDraft) => (e: { target: { value: string } }) => setDraft((d) => ({ ...d, [key]: e.target.value }));
  const text = (key: keyof QuestionDraft, label: string, maxLength: number) => (
    <label>
      {label}
      <input name={key} value={draft[key]} onChange={set(key)} maxLength={maxLength} spellCheck={false} />
    </label>
  );

  return (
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
          <textarea name={l === 'en' ? 'stemEn' : 'stemSv'} value={l === 'en' ? draft.stemEn : draft.stemSv} onChange={set(l === 'en' ? 'stemEn' : 'stemSv')} rows={3} required lang={l} />
        </label>
      ))}
      <label>
        {m.answerKey}
        <input name="answerKey" value={draft.answerKey} onChange={set('answerKey')} required spellCheck={false} />
      </label>
      {draft.type !== 'mc' ? null : (
        <label>
          {m.options}
          <textarea name="options" value={draft.options} onChange={set('options')} rows={4} required spellCheck={false} />
        </label>
      )}
      {text('tolerance', m.tolerance, 32)}
      {text('units', m.units, 32)}
      {text('symbolicForm', m.symbolicForm, 500)}
      <label>
        {m.rubric}
        <textarea name="rubric" value={draft.rubric} onChange={set('rubric')} rows={3} spellCheck={false} />
      </label>
      {lessonId === undefined && !exercise ? null : (
        <>
          <label>
            {m.lessonId}
            <input name="lessonId" defaultValue={lessonId} required={lessonId !== undefined} pattern="[0-9A-HJKMNP-TV-Z]{26}" maxLength={26} spellCheck={false} />
          </label>
          <label>
            {m.position}
            <input name="position" inputMode="numeric" pattern="[0-9]{1,9}" maxLength={9} />
          </label>
        </>
      )}
      {topics === undefined ? null : <TopicPicker topics={topics} selected={topicIds} legend={m.topicIds} m={m} />}
      {courseId === undefined ? null : (
        <label>
          <input type="checkbox" name="premium" value="true" /> {m.premiumQuestion}
        </label>
      )}
      <p className="qa-muted">{m.solutionHint}</p>
      {(['en', 'sv'] as const).map((l) => {
        const key = l === 'en' ? 'solutionEn' : 'solutionSv';
        return (
          <div key={l} className="qc-editor">
            <label className="qc-fields">
              {l === 'en' ? m.solutionEn : m.solutionSv}
              <textarea name={key} value={draft[key]} onChange={set(key)} rows={12} maxLength={20_000} spellCheck lang={l} />
            </label>
            <section aria-label={`${m.livePreview}: ${m.locales[l]}`} className="qc-preview" lang={l}>
              <LessonBody markdown={shown[key]} widgets={[]} locale={l} preview />
            </section>
          </div>
        );
      })}
      <SaveError state={state} m={m} />
      <button type="submit" disabled={saving}>
        {saving ? m.saving : m.saveQuestion}
      </button>
    </form>
  );
}

/**
 * Upload: the route signs a PUT bound to the type and exact size, then the browser sends the file straight to Storage.
 * The file is never shown here, so an uploaded SVG is never rendered inline.
 */
export function AssetUpload({ m }: { m: CmsMessages }) {
  const [file, setFile] = useState<File | undefined>();
  const [result, setResult] = useState<{ key?: string; error?: string }>({});
  const [busy, start] = useTransition();

  const upload = () =>
    start(async () => {
      if (file === undefined || !(ASSET_TYPES as readonly string[]).includes(file.type) || file.size < 1 || file.size > ASSET_MAX_BYTES) {
        setResult({ error: m.uploadType });
        return;
      }
      const signed = await requestUpload(file.type, file.size);
      if (!signed.ok) {
        setResult({ error: (Object.hasOwn(m.errors, signed.code) ? m.errors[signed.code] : undefined) ?? m.uploadFailed });
        return;
      }
      if (new URL(signed.uploadUrl).protocol !== 'https:') {
        setResult({ error: m.uploadFailed });
        return;
      }
      const put = await fetch(signed.uploadUrl, { method: 'PUT', headers: { 'content-type': file.type }, body: file }).catch(() => undefined);
      setResult(put?.ok === true ? { key: signed.assetKey } : { error: m.uploadFailed });
    });

  return (
    <section aria-labelledby="qc-upload">
      <h3 id="qc-upload">{m.upload}</h3>
      <div className="qo-form">
        <label>
          {m.uploadFile}
          <input type="file" accept={ASSET_TYPES.join(',')} onChange={(e) => setFile(e.target.files?.[0])} />
        </label>
        <button type="button" onClick={upload} disabled={busy || file === undefined}>
          {busy ? m.uploading : m.uploadButton}
        </button>
      </div>
      <p role="status">
        {result.key === undefined ? null : (
          <>
            {m.uploaded} <code>{result.key}</code>
          </>
        )}
      </p>
      {result.error === undefined ? null : (
        <p role="alert" className="qo-error">
          {result.error}
        </p>
      )}
    </section>
  );
}

/**
 * An exam template of `courseId`: created, or with `templateId` saved as its next version (ADR-0045).
 */
export function TemplateEditor({ courseId, templateId, topics, initial, m }: { courseId: string; templateId?: string; topics: Topic[]; initial: TemplateDraft; m: CmsMessages }) {
  const [draft, setDraft] = useState(initial);
  const [state, save, saving] = useActionState<SaveState, FormData>(saveTemplate, {});
  const set = (key: keyof TemplateDraft) => (e: { target: { value: string } }) => setDraft((d) => ({ ...d, [key]: e.target.value }));
  const toggle = (t: string) => setDraft((d) => ({ ...d, types: d.types.includes(t) ? d.types.filter((x) => x !== t) : [...d.types, t] }));

  return (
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
  );
}
