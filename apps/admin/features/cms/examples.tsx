'use client';

import type { QuestionExample } from '@qmath/modules/content/admin';
import { renderMarkdown } from '@qmath/render';
import { useMemo, type Ref } from 'react';
import type { CmsMessages } from './messages';

/** The text of a question or solution as students see it: without a language, a `:::question` block stays text. */
export function StudentText({ text }: { text: string }) {
  const html = useMemo(() => ({ __html: renderMarkdown(text) }), [text]);
  return <div className="qm-lesson-body" dangerouslySetInnerHTML={html} />;
}

/** Draws of a question with random numbers, in both languages; of a saved question also which `version` they show. */
export function Examples({ examples, version, m, ref }: { examples: QuestionExample[]; version?: number; m: CmsMessages; ref?: Ref<HTMLElement> }) {
  const heading = version === undefined ? m.examples : `${m.examplesOf} ${version}`;
  return (
    <section ref={ref} tabIndex={-1} aria-label={heading}>
      <h3>{heading}</h3>
      <p className="qa-muted">{m.examplesHint}</p>
      {examples.map((x, i) => (
        <section key={i} aria-label={`${m.example} ${i + 1}`}>
          <h4>
            {m.example} {i + 1}
          </h4>
          <div className="qc-editor">
            {(['en', 'sv'] as const).map((l) => (
              <dl key={l} className="qc-preview">
                <dt>{l === 'en' ? m.stemEn : m.stemSv}</dt>
                <dd lang={l}>
                  <StudentText text={x.stem[l]} />
                </dd>
                <dt>{m.answer}</dt>
                <dd lang={l}>
                  <code>{x.answer[l]}</code>
                </dd>
                <dt>{l === 'en' ? m.solutionEn : m.solutionSv}</dt>
                <dd lang={l}>
                  <StudentText text={x.solution?.[l] ?? ''} />
                </dd>
              </dl>
            ))}
          </div>
        </section>
      ))}
    </section>
  );
}
