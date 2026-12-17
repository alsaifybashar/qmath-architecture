import type { AdminComponents } from '@qmath/contracts/api';
import Link from 'next/link';
import { GET as listQuestions } from '../../../../api/admin/v1/cms/question-bank/route';
import { QuestionEditor, type QuestionDraft } from '../../../../../features/cms/editor';
import { cmsMessages, outcome } from '../../../../../features/cms/messages';
import { callAdmin, requireSection } from '../../../../../features/ops/admin-call';
import { Notice } from '../../../../../features/ops/views';
import '../../../../../features/ops/ops.css';
import '../../../../../features/cms/cms.css';
import 'katex/dist/katex.min.css';

type Question = AdminComponents['schemas']['Question'];

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const BLANK: QuestionDraft = {
  type: 'numeric', stemEn: '', stemSv: '', answerKey: '', tolerance: '', units: '', symbolicForm: '', rubric: '', solutionEn: '', solutionSv: '',
};

const draftOf = (x: Question): QuestionDraft => ({
  type: x.type,
  stemEn: x.stem.en,
  stemSv: x.stem.sv,
  answerKey: typeof x.answerKey === 'string' ? x.answerKey : JSON.stringify(x.answerKey),
  tolerance: x.tolerance === undefined ? '' : String(x.tolerance),
  units: x.units ?? '',
  symbolicForm: x.symbolicForm ?? '',
  rubric: x.rubric === undefined ? '' : JSON.stringify(x.rubric),
  solutionEn: x.solution?.en ?? '',
  solutionSv: x.solution?.sv ?? '',
});

/**
 * The question bank, newest first. `?course=` opens a new exam question for that course; `?edit=` opens a question of
 * this page in the editor (answer key and step-by-step solution, ADR-0045, ADR-0047).
 */
export default async function QuestionsPage({
  searchParams,
}: {
  searchParams: Promise<{ cursor?: string; edit?: string; course?: string; done?: string; error?: string; ref?: string }>;
}) {
  const { title } = await requireSection('content');
  const q = await searchParams;
  const cursor = typeof q.cursor === 'string' ? q.cursor : undefined;
  const course = typeof q.course === 'string' && ULID.test(q.course) ? q.course : undefined;
  const query = cursor === undefined ? '' : `?cursor=${encodeURIComponent(cursor)}`;
  const [m, list] = await Promise.all([
    cmsMessages(),
    callAdmin<AdminComponents['schemas']['QuestionPage'], []>(listQuestions, `/cms/question-bank${query}`),
  ]);
  const editing = list.ok ? list.body.items.find((x) => x.questionId === q.edit) : undefined;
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
      {course === undefined ? null : (
        <section aria-labelledby="qc-question">
          <h2 id="qc-question">{m.newExamQuestion}</h2>
          <QuestionEditor courseId={course} initial={BLANK} m={m} />
        </section>
      )}
      {editing === undefined ? null : (
        <section aria-labelledby="qc-question">
          <h2 id="qc-question">
            {m.editSolution}: <code>{editing.questionId}</code> <Link href={`/content/items/${editing.questionId}`}>{m.reviewItem}</Link>
          </h2>
          <QuestionEditor key={`${editing.questionId}-${editing.version}`} questionId={editing.questionId} initial={draftOf(editing)} m={m} />
        </section>
      )}
      {!list.ok ? (
        <p role="alert" className="qo-error">
          {m.loadFailed}
        </p>
      ) : list.body.items.length === 0 ? (
        <p>{m.noQuestions}</p>
      ) : (
        <table className="qo-table">
          <thead>
            <tr>
              <th scope="col">{m.question}</th>
              <th scope="col">{m.version}</th>
              <th scope="col">{m.solution}</th>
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
                    <Link href={editLink(x.questionId)}>{m.editSolution}</Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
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
