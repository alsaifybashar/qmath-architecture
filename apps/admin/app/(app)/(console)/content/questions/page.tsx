import { ScrollTable } from '../../../../../components/ui/ui';
import type { AdminComponents } from '@qmath/contracts/api';
import Link from 'next/link';
import { GET as getCourse } from '../../../../api/admin/v1/cms/courses/[courseId]/route';
import { GET as listQuestions } from '../../../../api/admin/v1/cms/question-bank/route';
import { GET as getQuestion } from '../../../../api/admin/v1/cms/question-bank/[questionId]/route';
import { attachItem } from '../../../../../features/cms/actions';
import { QuestionEditor, type QuestionDraft } from '../../../../../features/cms/editor';
import { editorMessages } from '../../../../../features/cms/editor-messages';
import '../../../../../features/cms/editor.css';
import { HINT_FIELDS, TYPICAL_FIELDS, type HintField, type TypicalField } from '../../../../../features/cms/error-text';
import { cmsMessages, errorText, outcome, type CmsMessages } from '../../../../../features/cms/messages';
import { savedExamples } from '../../../../../features/cms/saved-examples';
import { writeVariables } from '../../../../../features/cms/variables-text';
import { callAdmin, requireSection } from '../../../../../features/ops/admin-call';
import { Notice } from '../../../../../features/ops/views';
import '../../../../../features/ops/ops.css';
import '../../../../../features/cms/cms.css';
import 'katex/dist/katex.min.css';

type Question = AdminComponents['schemas']['Question'];
type Args = [{ params: Promise<Record<string, string>> }];
type Get = (request: Request, ...args: Args) => Promise<Response>;

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const hintsOf = (hints: NonNullable<Question['hints']>) =>
  Object.fromEntries(HINT_FIELDS.flatMap(({ n, en, sv }) => [[en, hints[n - 1]?.en ?? ''], [sv, hints[n - 1]?.sv ?? '']])) as Record<HintField, string>;
const typicalOf = (errors: NonNullable<Question['typicalErrors']>) =>
  Object.fromEntries(
    TYPICAL_FIELDS.flatMap(({ n, answer, en, sv }) => [[answer, String(errors[n - 1]?.answer ?? '')], [en, errors[n - 1]?.feedback.en ?? ''], [sv, errors[n - 1]?.feedback.sv ?? '']]),
  ) as Record<TypicalField, string>;
const BLANK: QuestionDraft = {
  type: 'numeric', stemEn: '', stemSv: '', answerKey: '', rule: '', ruleVariable: 'x', variables: '', options: '', tolerance: '', units: '', symbolicForm: '', rubric: '', solutionEn: '', solutionSv: '', difficulty: '', ...hintsOf([]), ...typicalOf([]),
};

const draftOf = (x: Question): QuestionDraft => ({
  type: x.type,
  stemEn: x.stem.en,
  stemSv: x.stem.sv,
  answerKey: typeof x.answerKey === 'string' ? x.answerKey : JSON.stringify(x.answerKey),
  rule: x.answerRule?.kind ?? '',
  ruleVariable: x.answerRule?.variable ?? 'x',
  variables: writeVariables(x.variables ?? []),
  options: (x.options ?? []).join('\n'),
  tolerance: x.tolerance === undefined ? '' : String(x.tolerance),
  units: x.units ?? '',
  symbolicForm: x.symbolicForm ?? '',
  rubric: x.rubric === undefined ? '' : JSON.stringify(x.rubric),
  solutionEn: x.solution?.en ?? '',
  solutionSv: x.solution?.sv ?? '',
  difficulty: x.difficulty ?? '',
  ...hintsOf(x.hints ?? []),
  ...typicalOf(x.typicalErrors ?? []),
});

/** The items a question backs, and a form to back the missing kind; a question without an item has no course (ADR-0049). */
function QuestionItems({ question, m }: { question: Question; m: CmsMessages }) {
  const items = question.items ?? [];
  const has = (t: string) => items.some((i) => i.itemType === t);
  return (
    <>
      {items.map((i) => (
        <span key={i.itemId}>
          <Link href={`/content/items/${i.itemId}`}>{i.itemType}</Link>{' '}
        </span>
      ))}
      {items.length === 0 || has('examQuestion') ? null : (
        <form action={attachItem}>
          <input type="hidden" name="questionId" value={question.questionId} />
          <input type="hidden" name="itemType" value="examQuestion" />
          <button type="submit">{m.useAsExamQuestion}</button>
        </form>
      )}
      {items.length === 0 || has('exercise') ? null : (
        <form action={attachItem}>
          <input type="hidden" name="questionId" value={question.questionId} />
          <input type="hidden" name="itemType" value="exercise" />
          <label>
            {m.lessonId}
            <input name="lessonId" required pattern="[0-9A-HJKMNP-TV-Z]{26}" maxLength={26} spellCheck={false} />
          </label>
          <button type="submit">{m.useAsExercise}</button>
        </form>
      )}
    </>
  );
}

/**
 * The question bank, newest first. `?course=` opens a new exam question for that course, with `&lesson=` an exercise of
 * that lesson; `?edit=` opens a question in the editor (answer key and step-by-step solution, ADR-0045,
 * ADR-0047, ADR-0049).
 */
export default async function QuestionsPage({
  searchParams,
}: {
  searchParams: Promise<{ cursor?: string; edit?: string; course?: string; lesson?: string; done?: string; error?: string; ref?: string }>;
}) {
  const { title } = await requireSection('content');
  const q = await searchParams;
  const cursor = typeof q.cursor === 'string' ? q.cursor : undefined;
  const course = typeof q.course === 'string' && ULID.test(q.course) ? q.course : undefined;
  const lesson = typeof q.lesson === 'string' && ULID.test(q.lesson) ? q.lesson : undefined;
  const query = cursor === undefined ? '' : `?cursor=${encodeURIComponent(cursor)}`;
  const edit = typeof q.edit === 'string' && ULID.test(q.edit) ? q.edit : undefined;
  const [m, em, list, found] = await Promise.all([
    cmsMessages(),
    editorMessages(),
    callAdmin<AdminComponents['schemas']['QuestionPage'], []>(listQuestions, `/cms/question-bank${query}`),
    edit === undefined ? undefined : callAdmin<Question, Args>(getQuestion as Get, `/cms/question-bank/${edit}`, {}, { params: Promise.resolve({ questionId: edit }) }),
  ]);
  const editing = found?.ok === true ? found.body : undefined;
  const topicCourse = course ?? editing?.courseId;
  const info =
    topicCourse === undefined
      ? undefined
      : await callAdmin<AdminComponents['schemas']['CmsCourse'], Args>(getCourse as Get, `/cms/courses/${topicCourse}`, {}, { params: Promise.resolve({ courseId: topicCourse }) });
  const topicsOf = (courseId: string | undefined) => (info?.ok === true && info.body.courseId === courseId ? info.body.topics : undefined);
  const editLink = (id: string) => `/content/questions?${cursor === undefined ? '' : `cursor=${encodeURIComponent(cursor)}&`}edit=${id}`;
  const lacks = (x: Question) => (['en', 'sv'] as const).filter((l) => !x.solution?.[l]?.trim()).map((l) => m.locales[l]);

  return (
    <>
      <p>
        <Link href="/content">{title}</Link>
      </p>
      <h1>{m.questionBank}</h1>
      <Notice notice={outcome(m, q)} />
      {q.ref === undefined ? null : (
        <p>
          {m.auditRef} <code>{q.ref}</code>
        </p>
      )}
      {info === undefined || info.ok ? null : (
        <p role="alert" className="qo-error">
          {m.topicsNotLoaded}
        </p>
      )}
      {course === undefined ? null : (
        <section aria-labelledby="qc-question">
          <h2 id="qc-question">{lesson === undefined ? m.newExamQuestion : m.newExercise}</h2>
          <QuestionEditor courseId={course} {...(lesson === undefined ? {} : { lessonId: lesson })} topics={topicsOf(course)} initial={BLANK} m={m} em={em} />
        </section>
      )}
      {found === undefined || found.ok ? null : (
        <p role="alert" className="qo-error">
          {errorText(m, found.code)}
        </p>
      )}
      {editing === undefined ? null : (
        <section aria-labelledby="qc-question">
          <h2 id="qc-question">
            {m.editSolution}: <code>{editing.questionId}</code>{' '}
            {(editing.items ?? []).map((i) => (
              <Link key={i.itemId} href={`/content/items/${i.itemId}`}>
                {m.reviewItem} ({i.itemType}){' '}
              </Link>
            ))}
          </h2>
          <QuestionEditor
            key={`${editing.questionId}-${editing.version}`}
            questionId={editing.questionId}
            exercise={(editing.items ?? []).some((i) => i.itemType === 'exercise')}
            topics={topicsOf(editing.courseId)}
            topicIds={editing.topicIds}
            initial={draftOf(editing)}
            saved={savedExamples(editing)}
            m={m}
            em={em}
          />
        </section>
      )}
      {!list.ok ? (
        <p role="alert" className="qo-error">
          {m.loadFailed}
        </p>
      ) : list.body.items.length === 0 ? (
        <p>{m.noQuestions}</p>
      ) : (
        <div className="qc-scroll" role="region" aria-label={m.questionBank} tabIndex={0}>
          <ScrollTable label={m.questionBank}>
          <table className="qo-table">
            <thead>
              <tr>
                <th scope="col">{m.question}</th>
                <th scope="col">{m.version}</th>
                <th scope="col">{m.solution}</th>
                <th scope="col">{m.items}</th>
                <th scope="col">
                  <span className="qo-sr">{m.edit}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {list.body.items.map((x) => {
                const missing = lacks(x);
                return (
                  <tr key={x.questionId}>
                    <td>
                      <span lang="en">{x.stem.en}</span> <span className="qa-muted">({x.type})</span>
                      <br />
                      <code>{x.questionId}</code>
                    </td>
                    <td>{x.version}</td>
                    <td className={missing.length > 0 ? 'qo-error' : undefined}>{missing.length > 0 ? `${m.solutionMissing} ${missing.join(', ')}` : m.solutionComplete}</td>
                    <td>
                      <QuestionItems question={x} m={m} />
                    </td>
                    <td>
                      <Link href={editLink(x.questionId)}>{m.editSolution}</Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </ScrollTable>
        </div>
      )}
      <p>
        {cursor === undefined ? null : <Link href="/content/questions">{m.firstPage}</Link>}{' '}
        {list.ok && list.body.nextCursor !== null ? (
          <Link href={`/content/questions?cursor=${encodeURIComponent(list.body.nextCursor)}`}>{m.nextPage}</Link>
        ) : null}
      </p>
    </>
  );
}
