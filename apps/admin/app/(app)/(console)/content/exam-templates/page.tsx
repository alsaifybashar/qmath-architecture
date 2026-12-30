import { ScrollTable } from '../../../../../components/ui/ui';
import type { AdminComponents } from '@qmath/contracts/api';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { GET as getCourse } from '../../../../api/admin/v1/cms/courses/[courseId]/route';
import { GET as listTemplates } from '../../../../api/admin/v1/cms/exam-templates/route';
import { GET as getItem } from '../../../../api/admin/v1/cms/items/[itemId]/route';
import { TemplateEditor } from '../../../../../features/cms/editor';
import { editorMessages } from '../../../../../features/cms/editor-messages';
import '../../../../../features/cms/editor.css';
import { cmsMessages, errorText, outcome } from '../../../../../features/cms/messages';
import { BLANK_TEMPLATE, draftOfTemplate, percentOf } from '../../../../../features/cms/template';
import { callAdmin, requireSection } from '../../../../../features/ops/admin-call';
import { Notice } from '../../../../../features/ops/views';
import '../../../../../features/ops/ops.css';

type S = AdminComponents['schemas'];
type Args = [{ params: Promise<Record<string, string>> }];
type Get = (request: Request, ...args: Args) => Promise<Response>;

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * The exam templates of one course, newest first, with each item's workflow state; `?edit=` opens a template of this page
 * in the form. Submit, review and publish happen on the item page, as for every CMS item (ADR-0045).
 */
export default async function ExamTemplatesPage({
  searchParams,
}: {
  searchParams: Promise<{ course?: string; cursor?: string; edit?: string; done?: string; error?: string; ref?: string }>;
}) {
  const { title } = await requireSection('content');
  const q = await searchParams;
  const course = typeof q.course === 'string' && ULID.test(q.course) ? q.course : undefined;
  if (course === undefined) redirect('/content');
  const cursor = typeof q.cursor === 'string' ? q.cursor : undefined;
  const page = `/content/exam-templates?course=${course}`;
  const [m, em, info, list] = await Promise.all([
    cmsMessages(),
    editorMessages(),
    callAdmin<S['CmsCourse'], Args>(getCourse as Get, `/cms/courses/${course}`, {}, { params: Promise.resolve({ courseId: course }) }),
    callAdmin<S['CmsExamTemplatePage'], []>(listTemplates, `/cms/exam-templates?courseId=${course}${cursor === undefined ? '' : `&cursor=${encodeURIComponent(cursor)}`}`),
  ]);
  // shortcut: one item read per row for state and versions (at most 20); have the list route return them if this page slows.
  const items = await Promise.all(
    (list.ok ? list.body.items : []).map((t) =>
      callAdmin<S['CmsItem'], Args>(getItem as Get, `/cms/items/${t.templateId}`, {}, { params: Promise.resolve({ itemId: t.templateId }) }),
    ),
  );
  const editing = list.ok ? list.body.items.find((t) => t.templateId === q.edit) : undefined;

  return (
    <>
      <p>
        <Link href="/content">{title}</Link>
      </p>
      <h1>
        {m.examTemplates}
        {info.ok ? (
          <>
            {': '}
            <span lang="en">{info.body.title.en}</span> / <span lang="sv">{info.body.title.sv}</span>
          </>
        ) : null}
      </h1>
      <Notice notice={outcome(m, q)} />
      {q.ref === undefined ? null : (
        <p>
          {m.auditRef} <code>{q.ref}</code>
        </p>
      )}
      <p>{m.templateNote}</p>
      {q.edit !== undefined && editing === undefined ? (
        <p role="status">
          {m.templateNotOnPage} <Link href={page}>{m.examTemplates}</Link>
        </p>
      ) : !info.ok ? (
        <p role="alert" className="qo-error">
          {m.topicsNotLoaded}
        </p>
      ) : editing === undefined ? (
        <section aria-labelledby="qc-template">
          <h2 id="qc-template">{m.newTemplate}</h2>
          {/* A save changes q.ref, so the next template starts from an empty form. */}
          <TemplateEditor key={q.ref} courseId={course} topics={info.body.topics} initial={BLANK_TEMPLATE} m={m} em={em} />
        </section>
      ) : (
        <section aria-labelledby="qc-template">
          <h2 id="qc-template">
            {m.editTemplate}: <code>{editing.templateId}</code>
          </h2>
          <TemplateEditor key={`${editing.templateId}-${editing.version}`} courseId={course} templateId={editing.templateId} topics={info.body.topics} initial={draftOfTemplate(editing)} m={m} em={em} />
          <p>
            <Link href={page}>{m.newTemplate}</Link>
          </p>
        </section>
      )}
      {!list.ok ? (
        <p role="alert" className="qo-error">
          {list.code === 'FORBIDDEN' ? errorText(m, list.code) : m.loadFailed}
        </p>
      ) : list.body.items.length === 0 ? (
        <p>{m.noTemplates}</p>
      ) : (
        <ScrollTable label={m.examTemplates}>
        <table className="qo-table">
          <caption>{m.examTemplates}</caption>
          <thead>
            <tr>
              <th scope="col">{m.title}</th>
              <th scope="col">{m.duration}</th>
              <th scope="col">{m.questions}</th>
              <th scope="col">{m.passMark}</th>
              <th scope="col">{m.premium}</th>
              <th scope="col">{m.state}</th>
              <th scope="col">{m.latestVersion}</th>
              <th scope="col">{m.publishedVersion}</th>
              <th scope="col">
                <span className="qo-sr">{m.edit}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {list.body.items.map((t, i) => {
              const item = items[i];
              const it = item?.ok === true ? item.body : undefined;
              return (
                <tr key={t.templateId}>
                  <th scope="row">
                    <span lang="en">{t.title.en}</span> / <span lang="sv">{t.title.sv}</span>
                  </th>
                  <td className="qo-num">
                    {Math.round(t.durationSec / 60)} {m.minutesShort}
                  </td>
                  <td className="qo-num">{t.questionCount}</td>
                  <td className="qo-num">{percentOf(t.passRatio)} %</td>
                  <td>{t.premium ? m.yes : m.no}</td>
                  <td>{it === undefined ? m.loadFailed : (m.states[it.state] ?? it.state)}</td>
                  <td className="qo-num">{it?.latestVersion ?? t.version}</td>
                  <td className="qo-num">{it?.publishedVersion ?? '–'}</td>
                  <td>
                    <Link href={`${page}&edit=${t.templateId}${cursor === undefined ? '' : `&cursor=${encodeURIComponent(cursor)}`}`}>
                      {m.editTemplate}
                      <span className="qo-sr">
                        : <span lang="en">{t.title.en}</span> / <span lang="sv">{t.title.sv}</span>
                      </span>
                    </Link>{' '}
                    <Link href={`/content/items/${t.templateId}`}>
                      {m.reviewItem}
                      <span className="qo-sr">
                        : <span lang="en">{t.title.en}</span> / <span lang="sv">{t.title.sv}</span>
                      </span>
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        </ScrollTable>
      )}
      <p>
        {cursor === undefined ? null : <Link href={page}>{m.firstPage}</Link>}{' '}
        {list.ok && list.body.nextCursor !== null ? <Link href={`${page}&cursor=${encodeURIComponent(list.body.nextCursor)}`}>{m.nextPage}</Link> : null}
      </p>
    </>
  );
}
