import type { AdminComponents } from '@qmath/contracts/api';
import { hasAdminGroup } from '@qmath/authz';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { GET as getCourse } from '../../../../../api/admin/v1/cms/courses/[courseId]/route';
import { GET as getItem } from '../../../../../api/admin/v1/cms/items/[itemId]/route';
import { GET as listVersions } from '../../../../../api/admin/v1/cms/items/[itemId]/versions/route';
import { GET as getVersion } from '../../../../../api/admin/v1/cms/items/[itemId]/versions/[version]/route';
import { GET as getQuestion } from '../../../../../api/admin/v1/cms/question-bank/[questionId]/route';
import { GET as getPreview } from '../../../../../api/admin/v1/cms/items/[itemId]/versions/[version]/preview/route';
import { Editor, type Draft } from '../../../../../../features/cms/editor';
import { previewOfQuestion, questionChecks } from '../../../../../../features/cms/editor-checks';
import { editorMessages } from '../../../../../../features/cms/editor-messages';
import { ChecksPanel, ItemHead, PathPanel, StateBadge, VersionList } from '../../../../../../features/cms/editor-panels';
import { QuestionPreview } from '../../../../../../features/cms/editor-preview';
import { Examples } from '../../../../../../features/cms/examples';
import { savedExamples } from '../../../../../../features/cms/saved-examples';
import { cmsMessages, missingText, outcome } from '../../../../../../features/cms/messages';
import { EditLessonForm, PublishJob, SavedPreview, VersionHistory, WorkflowForm } from '../../../../../../features/cms/views';
import { callAdmin, requireSection } from '../../../../../../features/ops/admin-call';
import { Notice } from '../../../../../../features/ops/views';
import '../../../../../../features/ops/ops.css';
import '../../../../../../features/cms/cms.css';
import '../../../../../../features/cms/editor.css';
import 'katex/dist/katex.min.css';
import '@qmath/render/widgets.css';

type S = AdminComponents['schemas'];
type Args = [{ params: Promise<Record<string, string>> }];
type Get = (request: Request, ...args: Args) => Promise<Response>;

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const VERSION = /^[1-9]\d{0,8}$/;

/** One item: workflow state, the editor with live preview, a saved version's preview, and the version history. */
export default async function ItemPage({
  params,
  searchParams,
}: {
  params: Promise<{ itemId: string }>;
  searchParams: Promise<{ from?: string; preview?: string; cursor?: string; done?: string; error?: string; ref?: string; missing?: string; job?: string; v?: string }>;
}) {
  const { admin } = await requireSection('content');
  const [{ itemId }, q, m, em] = await Promise.all([params, searchParams, cmsMessages(), editorMessages()]);
  if (!ULID.test(itemId)) notFound();
  const from = typeof q.from === 'string' && VERSION.test(q.from) ? q.from : undefined;
  const preview = typeof q.preview === 'string' && VERSION.test(q.preview) ? q.preview : undefined;
  const cursor = typeof q.cursor === 'string' ? q.cursor : undefined;
  const jobId = typeof q.job === 'string' && ULID.test(q.job) && typeof q.v === 'string' && VERSION.test(q.v) ? q.job : undefined;
  const call = <T,>(handler: unknown, path: string, version?: string) =>
    callAdmin<T, Args>(handler as Get, `/cms/items/${itemId}${path}`, {}, { params: Promise.resolve(version === undefined ? { itemId } : { itemId, version }) });
  const [item, versions, source, saved] = await Promise.all([
    call<S['CmsItem']>(getItem, ''),
    call<S['CmsVersionPage']>(listVersions, `/versions${cursor === undefined ? '' : `?cursor=${encodeURIComponent(cursor)}`}`),
    from === undefined ? undefined : call<S['CmsVersion']>(getVersion, `/versions/${from}`, from),
    preview === undefined ? undefined : call<S['CmsPreview']>(getPreview, `/versions/${preview}/preview`, preview),
  ]);
  if (!item.ok) {
    if (item.code === 'NOT_FOUND') notFound();
    return (
      <p role="alert" className="qo-error">
        {m.loadFailed}
      </p>
    );
  }

  const roles = { adminId: admin.adminId, groups: [...admin.groups] };
  const editor = hasAdminGroup(roles, ['cms-editor']);
  const reviewer = hasAdminGroup(roles, ['cms-reviewer']);
  const course =
    editor && item.body.itemType === 'lesson' && item.body.courseId !== undefined
      ? await callAdmin<S['CmsCourse'], Args>(getCourse as Get, `/cms/courses/${item.body.courseId}`, {}, { params: Promise.resolve({ courseId: item.body.courseId }) })
      : undefined;
  const bankId = item.body.questionId ?? itemId;
  const question =
    editor && (item.body.itemType === 'examQuestion' || item.body.itemType === 'exercise')
      ? await callAdmin<S['Question'], Args>(getQuestion as Get, `/cms/question-bank/${bankId}`, {}, { params: Promise.resolve({ questionId: bankId }) })
      : undefined;
  const drawn = question?.ok === true ? savedExamples(question.body) : undefined;
  const v = source?.ok === true ? source.body : undefined;
  const initial: Draft = {
    locale: v?.locale ?? 'en',
    body: v?.body ?? '',
    widgets: v?.widgets === undefined || v.widgets.length === 0 ? '' : JSON.stringify(v.widgets, null, 2),
    tutorMode: v?.tutorMode ?? '',
    changeNote: '',
  };
  const previewLocale = saved?.ok === true && versions.ok ? versions.body.items.find((x) => x.version === saved.body.version)?.locale : undefined;
  const { title, itemType, state, latestVersion, publishedVersion, questionId, courseId, publishJob } = item.body;
  // A finished publish shows only right after it was queued here; a running or failed one always does.
  const job = publishJob !== undefined && (publishJob.status !== 'succeeded' || jobId !== undefined) ? publishJob : undefined;
  const templatePage = `/content/exam-templates?course=${courseId ?? ''}&edit=${itemId}`;
  const missing = missingText(m, q.missing);
  const rows = versions.ok ? versions.body.items : [];
  const draftVersion = rows.find((x) => x.state === 'draft')?.version;
  const last = rows[0];
  const chrome = {
    crumb: <Link href="/content">{m.courses}</Link>,
    title: (
      <>
        {title === undefined ? <code>{itemId}</code> : `${title.en} / ${title.sv}`} <span className="qa-muted">({itemType})</span>
      </>
    ),
    badge: <StateBadge state={state} version={latestVersion} m={m} />,
    savedNote:
      last === undefined ? (
        em.notSaved
      ) : (
        <>
          <span aria-hidden="true">✓ </span>
          {em.saved} <time dateTime={last.createdAt}>{last.createdAt.slice(0, 16).replace('T', ' ')} UTC</time>
        </>
      ),
    submit: editor && draftVersion !== undefined ? <WorkflowForm action="submit" itemId={itemId} version={draftVersion} label={em.submitForReview} m={m} /> : null,
    aside: (
      <>
        <PathPanel state={state} em={em} />
        <VersionList itemId={itemId} versions={rows} publishedVersion={publishedVersion} editor={editor} em={em} m={m} />
      </>
    ),
    saved: [...new Set(rows.map((x) => x.locale))],
  };

  const notices = (
    <>
      {missing.length > 0 ? (
        <div role="alert" className="qo-error">
          <p>{m.missingTitle}</p>
          <ul>
            {missing.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
          {itemType === 'examTemplate' ? (
            <p>
              {m.missingFixTemplate} <Link href={templatePage}>{m.editTemplate}</Link>
            </p>
          ) : (
            <p>
              {m.missingFix} <Link href="/content/questions">{m.questionBank}</Link>
            </p>
          )}
        </div>
      ) : jobId !== undefined && job !== undefined ? null : (
        <Notice notice={outcome(m, q)} />
      )}
      {job === undefined ? null : <PublishJob job={job} m={m} />}
      {q.ref === undefined ? null : (
        <p>
          {m.auditRef} <code>{q.ref}</code>
        </p>
      )}
      {reviewer ? <p className="qa-muted">{m.codeHint}</p> : null}
      {reviewer && state === 'published' ? <WorkflowForm action="unpublish" itemId={itemId} label={m.unpublish} m={m} /> : null}

      {saved === undefined ? null : saved.ok ? (
        <SavedPreview preview={saved.body} locale={previewLocale} m={m} />
      ) : (
        <p role="alert" className="qo-error">
          {m.loadFailed}
        </p>
      )}
    </>
  );

  const asEditor = editor && itemType === 'lesson';
  const intro = (
    <>
      {course === undefined ? null : course.ok ? (
        <details>
          <summary>{m.editLesson}</summary>
          <EditLessonForm item={item.body} course={course.body} m={m} />
        </details>
      ) : (
        <p role="alert" className="qo-error">
          {m.loadFailed}
        </p>
      )}
      <p className="qa-muted">{from === undefined ? m.newDraft : `${m.editFrom} ${from}`}</p>
      {source !== undefined && !source.ok ? (
        <p role="alert" className="qo-error">
          {m.loadFailed}
        </p>
      ) : null}
    </>
  );
  return (
    <>
      {asEditor ? <Editor key={from ?? 'new'} itemId={itemId} initial={initial} m={m} em={em} chrome={{ ...chrome, notices: <>{notices}{intro}</> }} /> : null}
      {asEditor ? null : <ItemHead crumb={chrome.crumb} title={chrome.title} badge={chrome.badge} note={chrome.savedNote} actions={chrome.submit === null ? undefined : <div className="qe-primary">{chrome.submit}</div>} />}
      {asEditor ? null : notices}

      {question?.ok === false ? (
        <p role="alert" className="qo-error">
          {m.loadFailed}
        </p>
      ) : null}
      {question?.ok === true ? (
        <div className="qe-split">
          <QuestionPreview q={previewOfQuestion(question.body)} em={em} title={em.previewQuestion} />
          <div className="qe-aside">
            <ChecksPanel checks={questionChecks(previewOfQuestion(question.body))} em={em} names={m.locales} />
          </div>
        </div>
      ) : null}
      {drawn === undefined ? null : drawn.examples.length > 0 ? (
        <Examples examples={drawn.examples} version={drawn.version} m={m} />
      ) : (
        <p role="alert" className="qo-error">
          {m.version} {drawn.version}. {m.errors['EXAMPLES_REFUSED']} {m.missingNames['variables']}
        </p>
      )}

      {editor && itemType === 'examTemplate' ? (
        <p>
          {m.templateHint} <Link href={templatePage}>{m.editTemplate}</Link>
        </p>
      ) : editor && (itemType === 'examQuestion' || itemType === 'exercise') ? (
        <p>
          {m.examQuestionHint} <Link href={`/content/questions?edit=${questionId ?? itemId}`}>{m.editSolution}</Link>
        </p>
      ) : null}

      {asEditor ? null : <div className="qe-side">{chrome.aside}</div>}
      <div id="qc-history">
        {!versions.ok ? (
          <p role="alert" className="qo-error">
            {m.loadFailed}
          </p>
        ) : versions.body.items.length === 0 ? (
          <p>{m.noVersions}</p>
        ) : (
          <VersionHistory itemId={itemId} versions={versions.body.items} editor={editor} reviewer={reviewer} m={m} />
        )}
      </div>
      <p>
        {cursor === undefined ? null : <Link href={`/content/items/${itemId}`}>{m.firstPage}</Link>}{' '}
        {versions.ok && versions.body.nextCursor !== null ? (
          <Link href={`/content/items/${itemId}?cursor=${encodeURIComponent(versions.body.nextCursor)}`}>{m.nextPage}</Link>
        ) : null}
      </p>
    </>
  );
}
