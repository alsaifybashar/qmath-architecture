import type { AdminComponents } from '@qmath/contracts/api';
import Link from 'next/link';
import { GET as listQuestions } from '../../../../api/admin/v1/cms/question-bank/route';
import { SolutionEditor } from '../../../../../features/cms/editor';
import { cmsMessages, outcome } from '../../../../../features/cms/messages';
import { callAdmin, requireSection } from '../../../../../features/ops/admin-call';
import { Notice } from '../../../../../features/ops/views';
import '../../../../../features/ops/ops.css';
import '../../../../../features/cms/cms.css';
import 'katex/dist/katex.min.css';

type Question = AdminComponents['schemas']['Question'];

/** The question bank, newest first, with the step-by-step solution editor for the question picked by `?edit=`. */
export default async function QuestionsPage({
  searchParams,
}: {
  searchParams: Promise<{ cursor?: string; edit?: string; done?: string; error?: string; ref?: string }>;
}) {
  const { title } = await requireSection('content');
  const q = await searchParams;
  const cursor = typeof q.cursor === 'string' ? q.cursor : undefined;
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
      {editing === undefined ? null : (
        <section aria-labelledby="qc-solution">
          <h2 id="qc-solution">
            {m.solution}: <span lang="en">{editing.stem.en}</span>
          </h2>
          <SolutionEditor
            key={editing.questionId}
            questionId={editing.questionId}
            question={JSON.stringify(questionWrite(editing))}
            initial={editing.solution ?? { en: '', sv: '' }}
            m={m}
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
        <table>
          <thead>
            <tr>
              <th scope="col">{m.question}</th>
              <th scope="col">{m.version}</th>
              <th scope="col">{m.solution}</th>
              <th scope="col">
                <span className="qa-muted">{m.edit}</span>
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

/** The QuestionWrite fields the save sends back unchanged; the read-only ones are left out. */
function questionWrite({ questionId: _id, version: _v, updatedAt: _u, solution: _s, ...write }: Question) {
  return write;
}
