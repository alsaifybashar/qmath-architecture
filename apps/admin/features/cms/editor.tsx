'use client';

import { LessonBody } from '@qmath/render';
import { useActionState, useDeferredValue, useMemo, useState, useTransition } from 'react';
import { requestUpload, saveDraft, saveSolution, type SaveState } from './actions';
import type { CmsMessages } from './messages';
import { ASSET_MAX_BYTES, ASSET_TYPES, parseWidgets } from './widgets';

export interface Draft {
  locale: 'en' | 'sv';
  body: string;
  widgets: string;
  tutorMode: string;
  changeNote: string;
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
  const error = state.error === undefined ? undefined : Object.hasOwn(m.errors, state.error) ? m.errors[state.error] : m.failed;

  return (
    <div className="qc-editor">
      <form action={save} className="qo-form qc-fields">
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
        {error === undefined ? null : (
          <p role="alert" className="qo-error">
            {error}
            {state.ref === undefined ? null : (
              <>
                {' '}
                {m.auditRef} <code>{state.ref}</code>
              </>
            )}
          </p>
        )}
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

/**
 * The step-by-step solution of one question, per language, rendered live as students will see it on the review
 * (ADR-0047). `question` is the rest of the QuestionWrite, sent back unchanged with the new solution.
 */
export function SolutionEditor({
  questionId,
  question,
  initial,
  m,
}: {
  questionId: string;
  question: string;
  initial: { en: string; sv: string };
  m: CmsMessages;
}) {
  const [solution, setSolution] = useState(initial);
  const [state, save, saving] = useActionState<SaveState, FormData>(saveSolution, {});
  const shown = useDeferredValue(solution);
  const error = state.error === undefined ? undefined : Object.hasOwn(m.errors, state.error) ? m.errors[state.error] : m.failed;

  return (
    <form action={save} className="qo-form">
      <input type="hidden" name="questionId" value={questionId} />
      <input type="hidden" name="question" value={question} />
      <p className="qa-muted">{m.solutionHint}</p>
      {(['en', 'sv'] as const).map((locale) => (
        <div key={locale} className="qc-editor">
          <label className="qc-fields">
            {locale === 'en' ? m.solutionEn : m.solutionSv}
            <textarea
              name={locale === 'en' ? 'solutionEn' : 'solutionSv'}
              value={solution[locale]}
              onChange={(e) => setSolution((s) => ({ ...s, [locale]: e.target.value }))}
              rows={12}
              maxLength={20_000}
              spellCheck
            />
          </label>
          <section aria-label={`${m.livePreview}: ${m.locales[locale]}`} className="qc-preview" lang={locale}>
            <LessonBody markdown={shown[locale]} widgets={[]} locale={locale} preview />
          </section>
        </div>
      ))}
      {error === undefined ? null : (
        <p role="alert" className="qo-error">
          {error}
          {state.ref === undefined ? null : (
            <>
              {' '}
              {m.auditRef} <code>{state.ref}</code>
            </>
          )}
        </p>
      )}
      <button type="submit" disabled={saving}>
        {saving ? m.saving : m.saveSolution}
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
