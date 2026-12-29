'use client';

import type { AdminComponents } from '@qmath/contracts/api';
import { useState, type ReactNode } from 'react';
import { StatusBadge } from '../../components/ui/ui';
import type { EditorMessages } from './editor-messages';
import { StudentText } from './examples';

/** A question as the preview needs it; the strings are what the form holds, so a draft and a saved question look the same. */
export interface PreviewQuestion {
  type: string;
  stemEn: string;
  stemSv: string;
  answerKey: string;
  options: string;
  tolerance: string;
  units: string;
  hints: { en: string; sv: string }[];
  solutionEn: string;
  solutionSv: string;
}

export const previewOfQuestion = (x: AdminComponents['schemas']['Question']): PreviewQuestion => ({
  type: x.type,
  stemEn: x.stem.en,
  stemSv: x.stem.sv,
  answerKey: typeof x.answerKey === 'string' ? x.answerKey : JSON.stringify(x.answerKey),
  options: (x.options ?? []).join('\n'),
  tolerance: x.tolerance === undefined ? '' : String(x.tolerance),
  units: x.units ?? '',
  hints: (x.hints ?? []).map((h) => ({ en: h.en, sv: h.sv })),
  solutionEn: x.solution?.en ?? '',
  solutionSv: x.solution?.sv ?? '',
});

/** The student look at desktop or phone width; the toggle is two real buttons and the frame is plain content. */
export function StudentFrame({ label, lang, em, children }: { label: string; lang: 'en' | 'sv'; em: EditorMessages; children: ReactNode }) {
  const [width, setWidth] = useState<'desktop' | 'phone'>('desktop');
  return (
    <section className="qe-preview" aria-labelledby={`qe-frame-${lang}`}>
      <div className="qe-preview-bar">
        <h2 id={`qe-frame-${lang}`}>{label}</h2>
        <div role="group" aria-label={em.previewWidth} className="qe-seg">
          {(['desktop', 'phone'] as const).map((w) => (
            <button key={w} type="button" aria-pressed={width === w} onClick={() => setWidth(w)}>
              {em[w]}
            </button>
          ))}
        </div>
      </div>
      <div className="qe-student" data-width={width} lang={lang}>
        {children}
      </div>
      <p className="qa-muted">{em.previewNote}</p>
    </section>
  );
}

/** `{{a}}` is a random number, drawn per student; the preview shows its name, and the examples show real draws. */
const drawn = (s: string) => s.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, '⟦$1⟧');

function OneLanguage({ q, l, em }: { q: PreviewQuestion; l: 'en' | 'sv'; em: EditorMessages }) {
  const stem = drawn(l === 'en' ? q.stemEn : q.stemSv);
  const solution = drawn(l === 'en' ? q.solutionEn : q.solutionSv);
  const options = q.options.split('\n').filter((o) => o.trim() !== '');
  const hints = q.hints.flatMap((h, i) => ((l === 'en' ? h.en : h.sv).trim() === '' ? [] : [{ n: i + 1, text: drawn(l === 'en' ? h.en : h.sv) }]));
  return (
    <div className="qe-student" lang={l}>
      <p className="qe-lang">{l.toUpperCase()}</p>
      <h3>{em.stem}</h3>
      {stem.trim() === '' ? <p className="qe-missing">{em.empty}</p> : <StudentText text={stem} />}
      {q.type !== 'mc' ? null : (
        <ul className="qe-options">
          {options.map((o, i) => (
            <li key={i}>{drawn(o)}</li>
          ))}
        </ul>
      )}
      {hints.map((h) => (
        <div key={h.n}>
          <h3>
            {em.hint} {h.n}
          </h3>
          <StudentText text={h.text} />
        </div>
      ))}
      <h3>{em.solution}</h3>
      {solution.trim() === '' ? <p className="qe-missing">{em.empty}</p> : <StudentText text={solution} />}
    </div>
  );
}

/** Stem, options, hints and solution in both languages in the student look; the answer key sits apart, marked admin-only. */
export function QuestionPreview({ q, em, title }: { q: PreviewQuestion; em: EditorMessages; title: string }) {
  return (
    <section className="qe-qpreview" aria-label={title}>
      <h2>{title}</h2>
      {/\{\{/.test(JSON.stringify(q)) ? <p className="qa-muted">{em.randomNote}</p> : null}
      <OneLanguage q={q} l="en" em={em} />
      <OneLanguage q={q} l="sv" em={em} />
      <aside className="qe-admin" aria-labelledby="qe-admin-title">
        <p id="qe-admin-title">
          <StatusBadge tone="warn">{em.adminOnly}</StatusBadge> <span className="qa-muted">{em.adminOnlyNote}</span>
        </p>
        <dl>
          <dt>{em.answerKey}</dt>
          <dd>{q.answerKey.trim() === '' ? <span className="qe-missing">{em.empty}</span> : <code>{q.answerKey}</code>}</dd>
          <dt>{em.tolerance}</dt>
          <dd>{q.tolerance === '' ? em.noneSet : <code>{q.tolerance}</code>}</dd>
          <dt>{em.units}</dt>
          <dd>{q.units === '' ? em.noneSet : <code>{q.units}</code>}</dd>
        </dl>
      </aside>
    </section>
  );
}
