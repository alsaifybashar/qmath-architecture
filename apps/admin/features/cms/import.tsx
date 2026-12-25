'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { importFile, type ImportState } from './actions';
import { bothNames, planImport, refusalProblems, type ChosenFile, type CourseNames, type Problem } from './import-plan';
import type { CmsMessages } from './messages';

/** A server action takes at most 1 MB, and a lesson that can be published is far smaller. */
const MAX_BYTES = 500_000;

type Outcome = ChosenFile & { state: ImportState };

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'sv', { numeric: true });

function Problems({ problems, m }: { problems: Problem[]; m: CmsMessages }) {
  return (
    <ul className="qo-error">
      {problems.map((p, i) => (
        <li key={i}>
          {[p.line === undefined ? undefined : `${m.imports.line} ${p.line}`, p.where].filter(Boolean).join(', ')}
          {p.line === undefined && p.where === undefined ? null : ': '}
          {p.text}
          {p.reason === undefined ? null : <span lang="en"> {p.reason}</span>}
        </li>
      ))}
    </ul>
  );
}

/**
 * Chosen course files with what each would create, then their import one by one in name order. It stops at the first
 * refused file, so that lessons keep the order of their names; what is imported stays.
 */
export function ImportFiles({ courseId, course, m }: { courseId: string; course: CourseNames; m: CmsMessages }) {
  const router = useRouter();
  const [chosen, setChosen] = useState<ChosenFile[]>([]);
  const [tooBig, setTooBig] = useState<string[]>([]);
  const [done, setDone] = useState<Outcome[]>([]);
  const [refused, setRefused] = useState<Outcome>();
  const [running, setRunning] = useState<string>();
  const [ran, setRan] = useState(false);
  const plan = planImport(chosen, course, m);
  const ready = plan.filter((p) => p.problems.length === 0);

  async function choose(input: HTMLInputElement) {
    const files = [...(input.files ?? [])].sort(byName);
    const fits = files.filter((f) => f.size <= MAX_BYTES);
    // Some editors store å, ä and ö as two characters, which would not match the same name in the course.
    const read = await Promise.all(fits.map(async (f) => ({ name: f.name, text: (await f.text()).normalize('NFC') })));
    // Emptied, so that a corrected file with the same name can be chosen again.
    input.value = '';
    setTooBig(files.filter((f) => f.size > MAX_BYTES).map((f) => f.name));
    setChosen(read);
    setRefused(undefined);
    setRan(false);
  }

  async function run() {
    if (running !== undefined || ready.length === 0) return;
    setRefused(undefined);
    for (const { name, file } of ready) {
      const text = chosen.find((c) => c.name === name)?.text ?? '';
      if (file === undefined) continue;
      setRunning(name);
      const state = await importFile(courseId, file).catch((): ImportState => ({ error: 'INTERNAL' }));
      if (state.created === undefined) {
        setRefused({ name, text, state });
        break;
      }
      setDone((d) => [...d, { name, text, state }]);
      setChosen((c) => c.filter((f) => f.name !== name));
    }
    setRunning(undefined);
    setRan(true);
    router.refresh();
  }

  return (
    <>
      <p>
        <label>
          {m.imports.choose} <input type="file" accept=".txt,text/plain" multiple disabled={running !== undefined} onChange={(e) => void choose(e.currentTarget)} />
        </label>
      </p>
      {tooBig.length === 0 ? null : (
        <p role="alert" className="qo-error">
          {m.imports.tooBig} {tooBig.join(', ')}
        </p>
      )}
      <div role="status">
        {running === undefined ? null : (
          <p>
            {m.imports.running} {running}
          </p>
        )}
        {running !== undefined || !ran ? null : (
          <p>
            {m.imports.imported}: {done.length}. {refused === undefined ? null : `${m.imports.stopped} ${refused.name}. `}
            {chosen.length === 0 ? null : `${m.imports.remaining}: ${chosen.map((c) => c.name).join(', ')}.`}
          </p>
        )}
      </div>

      {done.length === 0 ? null : (
        <section aria-labelledby="imported">
          <h2 id="imported">{m.imports.imported}</h2>
          <ul>
            {done.map(({ name, state: { created, ref } }, i) => (
              <li key={i}>
                <strong>{name}</strong>:{' '}
                {created?.lessonId === undefined ? null : (
                  <>
                    <Link href={`/content/items/${created.lessonId}?preview=1`}>{m.imports.previewSv}</Link>,{' '}
                    <Link href={`/content/items/${created.lessonId}?preview=2`}>{m.imports.previewEn}</Link>.{' '}
                  </>
                )}
                {created === undefined || created.exercises === 0 ? null : `${m.imports.exercises}: ${created.exercises}. `}
                {created === undefined || created.examQuestions === 0 ? null : `${m.imports.examQuestions}: ${created.examQuestions}. `}
                {created?.examTemplateId === undefined ? null : `${m.imports.exam}. `}
                {ref === undefined ? null : (
                  <span className="qa-muted">
                    {m.auditRef} <code>{ref}</code>
                  </span>
                )}
              </li>
            ))}
          </ul>
          <p>{m.imports.checkPreview}</p>
          <p>
            <Link href={`/content/review?course=${courseId}`}>{m.batch.link}</Link>
          </p>
        </section>
      )}

      {plan.length === 0 ? null : (
        <section aria-labelledby="chosen">
          <h2 id="chosen">{m.imports.chosen}</h2>
          {plan.map(({ name, file, problems, newChapter, newTopics }) => (
            <section key={name} aria-label={name}>
              <h3>{name}</h3>
              {refused?.name === name ? <Problems problems={refusalProblems(refused.text, refused.state, m)} m={m} /> : null}
              {problems.length === 0 ? null : (
                <>
                  <p className="qo-error">{m.imports.cannot}</p>
                  <Problems problems={problems} m={m} />
                </>
              )}
              {file === undefined || problems.length > 0 ? null : (
                <ul>
                  {file.lesson === undefined ? null : (
                    <li>
                      {m.imports.lesson}: {bothNames(file.lesson.title)}
                    </li>
                  )}
                  {file.lesson?.chapter === undefined ? null : (
                    <li>
                      {m.imports.chapter}: {bothNames(file.lesson.chapter)} {newChapter === undefined ? null : <strong>({m.imports.isNew})</strong>}
                    </li>
                  )}
                  {file.exercises === undefined ? null : (
                    <li>
                      {m.imports.exercises}: {file.exercises.length}
                    </li>
                  )}
                  {file.examQuestions === undefined ? null : (
                    <li>
                      {m.imports.examQuestions}: {file.examQuestions.length}
                    </li>
                  )}
                  {file.examTemplate === undefined ? null : (
                    <li>
                      {m.imports.exam}: {bothNames(file.examTemplate.title)}
                    </li>
                  )}
                  {newTopics.map((t) => (
                    <li key={bothNames(t)}>
                      {m.imports.topic}: {bothNames(t)} <strong>({m.imports.isNew})</strong>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
          <p>{m.imports.hint}</p>
          <button type="button" aria-disabled={running !== undefined || ready.length === 0} onClick={() => void run()}>
            {m.imports.run} ({ready.length})
          </button>
        </section>
      )}
    </>
  );
}
