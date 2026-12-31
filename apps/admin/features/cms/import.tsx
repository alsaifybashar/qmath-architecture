'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { StatusBadge, type BadgeTone } from '../../components/ui/ui';
import { importFile, type ImportState } from './actions';
import { writeRule } from './answer-rules';
import { AnswerText, TypicalErrors } from './editor-preview';
import type { ImportQuestion } from './import-file';
import { importText, type ImportText } from './import-messages';
import { bothNames, planImport, refusalProblems, type ChosenFile, type CourseNames, type PlannedFile, type Problem } from './import-plan';
import { currentStep, formatSize, totals, typeCounts, verdicts, type Verdict } from './import-view';
import './import.css';
import type { CmsMessages } from './messages';
import { writeVariables } from './variables-text';

/** A server action takes at most 1 MB, and a lesson that can be published is far smaller. */
const MAX_BYTES = 500_000;

type Outcome = ChosenFile & { state: ImportState };

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'sv', { numeric: true });
const TONE: Record<Verdict, BadgeTone> = { ready: 'good', errors: 'bad', refused: 'bad', imported: 'good', waiting: 'neutral' };
const sizeOf = ({ text, tooBig }: ChosenFile, t: ImportText) => (tooBig ? t.tooBigSize : formatSize(new TextEncoder().encode(text).length));

function Verdicted({ verdict, t }: { verdict: Verdict; t: ImportText }) {
  return <StatusBadge tone={TONE[verdict]}>{t.verdict[verdict]}</StatusBadge>;
}

function Steps({ step, t }: { step: number; t: ImportText }) {
  return (
    <ol className="qi-steps">
      {t.steps.map((label, i) => (
        <li key={label} {...(i + 1 === step ? { 'aria-current': 'step' as const } : {})} data-state={i + 1 < step ? 'done' : undefined}>
          {label}
          {i + 1 === step ? <span className="qi-step-state">{t.stepNow}</span> : i + 1 < step ? <span className="qi-step-state">{t.stepDone}</span> : null}
        </li>
      ))}
    </ol>
  );
}

function TypeChips({ questions, t }: { questions: ImportQuestion[]; t: ImportText }) {
  return (
    <ul className="qi-chips" aria-label={t.perType}>
      {typeCounts(questions).map(({ type, count }) => (
        <li key={type} className="qi-chip">
          {t.typeNames[type] ?? type} {count}
        </li>
      ))}
    </ul>
  );
}

/** What the author wrote, uninterpreted, so that a line that landed in the wrong field shows before anything is created. */
function Questions({ title, questions, t }: { title: string; questions: ImportQuestion[] | undefined; t: ImportText }) {
  if (questions === undefined || questions.length === 0) return null;
  return (
    <details className="qi-inner">
      <summary>
        {title}: {questions.length} <TypeChips questions={questions} t={t} />
      </summary>
      <div className="qi-scroll">
        <table className="qi-table" aria-label={`${title}: ${questions.length}`}>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">{t.stem}</th>
              <th scope="col">{t.typeCol}</th>
              <th scope="col">{t.options}</th>
              <th scope="col">{t.answerKey}</th>
              <th scope="col">{t.tolerance}</th>
              <th scope="col">{t.unit}</th>
            </tr>
          </thead>
          <tbody>
            {questions.map((q, i) => (
              <tr key={i}>
                <th scope="row">{i + 1}</th>
                <td className="qi-stem">
                  <span lang="sv">{q.stem.sv}</span>
                  <span lang="en">{q.stem.en}</span>
                  {q.typicalErrors === undefined ? null : (
                    <details>
                      <summary>
                        {t.typicalErrors}: {q.typicalErrors.length}
                      </summary>
                      <TypicalErrors errors={q.typicalErrors.map((e) => ({ answer: String(e.answer), ...e.feedback }))} rule={q.answerRule?.kind ?? ''} />
                    </details>
                  )}
                  {q.variables === undefined ? null : (
                    <span className="qi-src">
                      {t.random}: {writeVariables(q.variables)}
                    </span>
                  )}
                </td>
                <td>{t.typeNames[q.type] ?? q.type}</td>
                <td className="qi-src qi-options">{q.options?.join('\n') ?? '–'}</td>
                <td className="qi-src">
                  <AnswerText answer={String(q.answerKey)} rule={q.answerRule?.kind ?? ''} />
                  {q.answerRule === undefined ? null : (
                    <>
                      <br />
                      {t.answerRule}: {writeRule(q.answerRule)}
                    </>
                  )}
                </td>
                <td>{q.tolerance ?? '–'}</td>
                <td>{q.units ?? '–'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

/** One line each, as the author reads it: `Line 4, Exam question 1, Question: Already in the course: …`. */
function ProblemList({ problems, m, t }: { problems: Problem[]; m: CmsMessages; t: ImportText }) {
  return (
    <ul className="qi-problems">
      {problems.map((p, i) => (
        <li key={i}>
          <strong>{[p.line === undefined ? undefined : `${m.imports.line} ${p.line}`, p.where].filter(Boolean).join(', ') || t.noLine}:</strong> {p.text}
          {p.reason === undefined ? null : <span lang="en"> {p.reason}</span>}
        </li>
      ))}
    </ul>
  );
}

export function FilePlan({ planned, refusal, verdict, m, t }: { planned: PlannedFile; refusal: Problem[]; verdict: Verdict; m: CmsMessages; t: ImportText }) {
  const { name, file, newChapter, newTopics } = planned;
  const problems = [...refusal, ...planned.problems];
  const warnings = planned.warnings ?? [];
  const questions = (file?.exercises?.length ?? 0) + (file?.examQuestions?.length ?? 0);
  const fresh = (n: { sv: string; en: string }) => newTopics.some((x) => x.sv === n.sv && x.en === n.en);
  return (
    <details open={problems.length + warnings.length > 0} role="region" aria-label={name}>
      <summary>
        <span>{name}</span>
        <Verdicted verdict={verdict} t={t} />
        {file === undefined || problems.length > 0 ? null : (
          <span className="qi-muted">
            {[
              file.lesson === undefined ? undefined : bothNames(file.lesson.title),
              file.examTemplate === undefined ? undefined : `${t.exam}: ${bothNames(file.examTemplate.title)}`,
              questions === 0 ? undefined : t.questionsOf(questions),
              newTopics.length === 0 ? undefined : `${t.tiles.topics} ${newTopics.length}`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        )}
      </summary>
      <div className="qi-body">
        {file === undefined || problems.length > 0 ? (
          <ProblemList problems={problems} m={m} t={t} />
        ) : (
          <>
            <ul className="qi-facts">
              {file.lesson === undefined ? null : (
                <li>
                  <strong>{m.imports.lesson}:</strong> {bothNames(file.lesson.title)}
                </li>
              )}
              {file.lesson?.chapter === undefined ? null : (
                <li>
                  <strong>{m.imports.chapter}:</strong> {bothNames(file.lesson.chapter)}
                  {newChapter === undefined ? null : <span className="qi-new"><StatusBadge tone="warn">{t.newChapter}</StatusBadge></span>}
                </li>
              )}
              {file.examTemplate === undefined ? null : (
                <li>
                  <strong>{t.exam}:</strong> {bothNames(file.examTemplate.title)}. {t.examFacts(file.examTemplate.durationSec / 60, file.examTemplate.questionCount, Number((file.examTemplate.passRatio * 100).toFixed(2)))}
                </li>
              )}
            </ul>
            {warnings.length === 0 ? null : (
              <div className="qi-callout">
                <p>
                  <StatusBadge tone="warn">{t.lookAt}</StatusBadge> {t.lookAtNote}
                </p>
                <ProblemList problems={warnings} m={m} t={t} />
              </div>
            )}
            {newTopics.length === 0 ? null : (
              <div className="qi-callout">
                <p><strong>{t.newTopicsTitle}</strong></p>
                <ul>
                  {newTopics.map((n) => (
                    <li key={bothNames(n)}>{bothNames(n)}</li>
                  ))}
                </ul>
              </div>
            )}
            <Questions title={m.imports.exercises} questions={file.exercises} t={t} />
            <Questions title={m.imports.examQuestions} questions={file.examQuestions} t={t} />
            {file.topics === undefined || file.topics.length === 0 ? null : (
              <details className="qi-inner">
                <summary>{t.buildsOnTitle}: {file.topics.length}</summary>
                <ul className="qi-links">
                  {file.topics.map(({ title, buildsOn }) => (
                    <li key={bothNames(title)}>
                      {bothNames(title)}
                      {fresh(title) ? <span className="qi-new"><StatusBadge tone="warn">{m.imports.isNew}</StatusBadge></span> : null}
                      {' – '}
                      {t.buildsOn}: {buildsOn === undefined ? m.imports.sameLinks : buildsOn.map(bothNames).join('; ') || m.imports.noLinks}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
      </div>
    </details>
  );
}

/**
 * Chosen course files with what each would create, then their import one by one in name order. It stops before the
 * first file with errors and at the first refused one, so that lessons keep the order of their names.
 */
export function ImportFiles({ courseId, course, m }: { courseId: string; course: CourseNames; m: CmsMessages }) {
  const t = importText(m.imports.lang);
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
  const states = verdicts(plan, refused?.name);
  const sum = totals(plan, states);
  const refusal = refused === undefined ? [] : refusalProblems(refused.text, refused.state, m);
  const errorCount = refusal.length + sum.errors;
  const errorFiles = sum.errorFiles + (refused === undefined ? 0 : 1);
  const step = currentStep(chosen.length, errorCount, ran && done.length > 0 && chosen.length === 0);
  const off = running !== undefined || ready.length === 0;
  const why = running !== undefined ? t.whyDisabled.running : blocked !== undefined && ready.length === 0 ? t.whyDisabled.errors : ready.length === 0 ? t.whyDisabled.none : blocked === undefined ? undefined : t.stopsBefore(blocked.name);
  const readyPlan = plan.filter((_, i) => states[i] === 'ready');
  const newTopics = readyPlan.flatMap((p) => p.newTopics);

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
    if (off) return;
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
    <div className="qi">
      <section className="qi-card" aria-labelledby="qi-how">
        <h2 id="qi-how">{t.how}</h2>
        <Steps step={step} t={t} />
        <p>{t.order}</p>
        <p className="qi-muted">{m.imports.intro}</p>
      </section>

      <section className="qi-card" aria-labelledby="qi-files">
        <h2 id="qi-files">{t.filesChosen}</h2>
        <div className="qi-choose">
          <label>
            {m.imports.choose} <input type="file" accept=".txt,text/plain" multiple disabled={running !== undefined} onChange={(e) => void choose(e.currentTarget)} />
          </label>
          <span className="qi-muted">{t.chooseHelp}</span>
        </div>
        {plan.length === 0 ? (
          <p className="qi-muted">{t.noFiles}</p>
        ) : (
          <ul className="qi-files">
            {plan.map((p, i) => {
              const v = states[i] as Verdict;
              const file = chosen.find((c) => c.name === p.name);
              return (
                <li key={p.name} data-verdict={v}>
                  <span className="qi-name">
                    {p.name}
                    {file === undefined ? null : <span className="qi-size">{sizeOf(file, t)}</span>}
                  </span>
                  <Verdicted verdict={v} t={t} />
                  <p className="qi-note">{t.verdictNote[v]}</p>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {errorCount === 0 ? null : (
        <section className="qi-card qi-alert" role="alert" aria-labelledby="qi-errors">
          <h2 id="qi-errors">
            {t.errorsCount(errorCount, errorFiles)}
          </h2>
          <p>{t.errorsLead}</p>
        </section>
      )}

      {readyPlan.length === 0 ? null : (
        <section className="qi-card" aria-labelledby="qi-overview">
          <h2 id="qi-overview">{t.overview}</h2>
          <dl className="qi-tiles">
            <div>
              <dt>{t.tiles.files}</dt>
              <dd>{t.ofFiles(sum.ready, sum.files)}</dd>
            </div>
            <div>
              <dt>{t.tiles.exercises}</dt>
              <dd>{sum.exercises}</dd>
            </div>
            <div>
              <dt>{t.tiles.examQuestions}</dt>
              <dd>{sum.examQuestions}</dd>
            </div>
            <div>
              <dt>{t.tiles.chapters}</dt>
              <dd>{sum.newChapters}</dd>
            </div>
            <div>
              <dt>{t.tiles.topics}</dt>
              <dd>{sum.newTopics}</dd>
            </div>
          </dl>
          {newTopics.length === 0 ? (
            <div className="qi-callout" data-quiet>
              <p>{t.noNewTopics}</p>
            </div>
          ) : (
            <div className="qi-callout">
              <p>
                <StatusBadge tone="warn">{t.newTopicsTitle}</StatusBadge> {t.newTopicsWarn}
              </p>
              <ul>
                {newTopics.map((n) => (
                  <li key={bothNames(n)}>{bothNames(n)}</li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {plan.length === 0 ? null : (
        <section aria-labelledby="qi-plan">
          <h2 id="qi-plan">{t.planTitle}</h2>
          <div className="qi-plan">
            {plan.map((p, i) => (
              <FilePlan key={p.name} planned={p} refusal={p.name === refused?.name ? refusal : []} verdict={states[i] as Verdict} m={m} t={t} />
            ))}
          </div>
          <p className="qi-muted">{m.imports.hint}</p>
        </section>
      )}

      {plan.length === 0 ? null : (
        <section className="qi-card qi-action" aria-labelledby="qi-run">
          <h2 id="qi-run">{t.actionTitle}</h2>
          <p>{t.willImport(ready.length, plan.length)}</p>
          <button type="button" className="qa-primary" aria-disabled={off} aria-describedby="qi-why qi-rule" onClick={() => void run()}>
            {running === undefined ? t.runN(ready.length) : t.running}
          </button>
          <p id="qi-why" className={why === undefined ? undefined : 'qi-why'}>
            {why}
          </p>
          <p id="qi-rule" className="qi-muted">
            {t.stopRule}
          </p>
        </section>
      )}

      <div role="status" className="qi-status">
        {running === undefined ? null : (
          <p>
            {m.imports.running} {running}
          </p>
        )}
        {running !== undefined || !ran ? null : (
          <p className={refused === undefined ? undefined : 'qi-why'}>
            {[`${m.imports.imported}: ${done.length}.`, refused === undefined ? undefined : `${m.imports.stopped} ${refused.name}.`, chosen.length === 0 ? undefined : `${m.imports.remaining}: ${chosen.map((c) => c.name).join(', ')}.`].filter(Boolean).join(' ')}
          </p>
        )}
      </div>

      {running !== undefined || !ran ? null : (
        <section className={`qi-card qi-result${refused === undefined ? '' : ' qi-result-bad'}`} aria-labelledby="qi-result">
          <h2 id="qi-result">{t.resultTitle}</h2>
            {done.length === 0 ? null : (
              <>
                <h3>{t.resultCreated}</h3>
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
              </>
            )}
            {done.length === 0 ? null : (
              <>
                <h3>{t.resultNext}</h3>
                <p>{m.imports.checkPreview}</p>
                <p>
                  <Link className="qa-primary qi-cta" href={`/content/review?course=${courseId}`}>
                    {t.review}
                  </Link>
                </p>
              </>
            )}
          </section>
        )}
    </div>
  );
}
