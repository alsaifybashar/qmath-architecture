'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { importFile, type ImportState } from './actions';
import { fieldName } from './error-text';
import type { ImportQuestion } from './import-file';
import { bothNames, planImport, refusalProblems, type ChosenFile, type CourseNames, type Problem } from './import-plan';
import type { CmsMessages } from './messages';
import { writeVariables } from './variables-text';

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

/** What the author wrote, uninterpreted, so that a line that landed in the wrong field shows before anything is created. */
function Questions({ title, questions, m }: { title: string; questions: ImportQuestion[] | undefined; m: CmsMessages }) {
  if (questions === undefined) return null;
  return (
    <table className="qo-table">
      <caption>
        {title}: {questions.length}
      </caption>
      <thead>
        <tr>
          <th scope="col">{m.imports.number}</th>
          {['stem.sv', 'stem.en', 'type', 'variables', 'options', 'answerKey', 'tolerance', 'units'].map((f) => (
            <th key={f} scope="col">
              {fieldName(m, f)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {questions.map((q, i) => (
          <tr key={i}>
            <th scope="row">{i + 1}</th>
            <td lang="sv" className="qc-source">{q.stem.sv}</td>
            <td lang="en" className="qc-source">{q.stem.en}</td>
            <td>{m.typeNames[q.type] ?? q.type}</td>
            <td className="qc-source">{q.variables === undefined ? '–' : writeVariables(q.variables)}</td>
            <td className="qc-source">{q.options?.join('\n') ?? '–'}</td>
            <td className="qc-source">{String(q.answerKey)}</td>
            <td>{q.tolerance ?? '–'}</td>
            <td>{q.units ?? '–'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Chosen course files with what each would create, then their import one by one in name order. It stops before the
 * first file with errors and at the first refused one, so that lessons keep the order of their names.
 */
export function ImportFiles({ courseId, course, m }: { courseId: string; course: CourseNames; m: CmsMessages }) {
  const router = useRouter();
  const [chosen, setChosen] = useState<ChosenFile[]>([]);
  const [done, setDone] = useState<Outcome[]>([]);
  const [refused, setRefused] = useState<Outcome>();
  const [running, setRunning] = useState<string>();
  const [ran, setRan] = useState(false);
  // Parsing renders every formula, so it runs only when the files or the course change.
  const plan = useMemo(() => planImport(chosen, course, m), [chosen, course, m]);
  const blocked = plan.find((p) => p.problems.length > 0);
  const ready = blocked === undefined ? plan : plan.slice(0, plan.indexOf(blocked));

  async function choose(input: HTMLInputElement) {
    const files = [...(input.files ?? [])].sort(byName);
    // Some editors store å, ä and ö as two characters, which would not match the same name in the course.
    const read = await Promise.all(files.map(async (f) => (f.size > MAX_BYTES ? { name: f.name, text: '', tooBig: true } : { name: f.name, text: (await f.text()).normalize('NFC') })));
    // Emptied, so that a corrected file with the same name can be chosen again.
    input.value = '';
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
                  {file.examTemplate === undefined ? null : (
                    <li>
                      {m.imports.exam}: {bothNames(file.examTemplate.title)}. {m.minutes}: {file.examTemplate.durationSec / 60}. {fieldName(m, 'questionCount')}: {file.examTemplate.questionCount}. {fieldName(m, 'passRatio')}:{' '}
                      {Number((file.examTemplate.passRatio * 100).toFixed(2))} %.
                    </li>
                  )}
                  {newTopics.map((t) => (
                    <li key={bothNames(t)}>
                      {m.imports.topic}: {bothNames(t)} <strong>({m.imports.isNew})</strong>
                    </li>
                  ))}
                  {file.topics?.map(({ title, buildsOn }) => (
                    <li key={`links ${bothNames(title)}`}>
                      {bothNames(title)}. {m.buildsOn}: {buildsOn === undefined ? m.imports.sameLinks : buildsOn.map(bothNames).join('; ') || m.imports.noLinks}.
                    </li>
                  ))}
                </ul>
              )}
              {file === undefined || problems.length > 0 ? null : (
                <>
                  <Questions title={m.imports.exercises} questions={file.exercises} m={m} />
                  <Questions title={m.imports.examQuestions} questions={file.examQuestions} m={m} />
                </>
              )}
            </section>
          ))}
          <p>{m.imports.hint}</p>
          {blocked === undefined ? null : (
            <p className="qo-error">
              {m.imports.blocked} {blocked.name}.
            </p>
          )}
          <button type="button" aria-disabled={running !== undefined || ready.length === 0} onClick={() => void run()}>
            {m.imports.run} ({ready.length})
          </button>
        </section>
      )}
    </>
  );
}
