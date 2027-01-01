import { hasAdminGroup } from '@qmath/authz';
import type { AdminComponents } from '@qmath/contracts/api';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { GET as listReview } from '../../../api/admin/v1/cms/courses/[courseId]/review/route';
import { GET as listCourses } from '../../../api/admin/v1/cms/courses/route';
import { PageHeader } from '../../../../components/ui/ui';
import { cmsMessages, outcome } from '../../../../features/cms/messages';
import { collectPages } from '../../../../features/cms/pipeline';
import { pipelineText } from '../../../../features/cms/pipeline-messages';
import { Pipeline } from '../../../../features/cms/pipeline-view';
import { ChapterForm, CreateForm, EditCourseForm, LessonList, TopicForm } from '../../../../features/cms/views';
import { callAdmin, requireSection } from '../../../../features/ops/admin-call';
import { Notice } from '../../../../features/ops/views';
import '../../../../features/cms/pipeline.css';
import '../../../../features/ops/ops.css';
import '../../../../features/cms/cms.css';

type S = AdminComponents['schemas'];
type CmsCoursePage = S['CmsCoursePage'];
type Args = [{ params: Promise<Record<string, string>> }];
type Get = (request: Request, ...args: Args) => Promise<Response>;

const inChapter = (course: CmsCoursePage['items'][number], lessonId: string) => course.chapters.some((ch) => ch.lessonIds.includes(lessonId));
/** ULIDs sort by creation time, and the course list has no order of its own. */
const newest = <T extends { courseId: string }>(courses: T[]): T | undefined => courses.reduce<T | undefined>((a, x) => (a === undefined || x.courseId > a.courseId ? x : a), undefined);
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
/** Pages of 50 that one view reads of the review list; a larger course is shown as "at least". */
const REVIEW_PAGES = 5;

/** The batch action runs in this page's function, so it gets the admin routes' `maxDuration` (api.md §2.8). */
export const maxDuration = 30;

/**
 * One course at a time: where it stands in the pipeline, then its structure (chapters, topics, lessons). Exercises and
 * exam items open by ID. Each route checks the role again.
 * A save only changes the query string, which keeps form state, so each course form is keyed by the course it shows.
 */
export default async function ContentPage({
  searchParams,
}: {
  searchParams: Promise<{ cursor?: string; course?: string; open?: string; topic?: string; done?: string; error?: string; ref?: string }>;
}) {
  const { admin } = await requireSection('content');
  const q = await searchParams;
  if (typeof q.open === 'string' && ULID.test(q.open.trim())) redirect(`/content/items/${q.open.trim()}`);
  const cursor = typeof q.cursor === 'string' ? q.cursor : undefined;
  const [m, list] = await Promise.all([
    cmsMessages(),
    callAdmin<CmsCoursePage, []>(listCourses, `/cms/courses${cursor === undefined ? '' : `?cursor=${encodeURIComponent(cursor)}`}`),
  ]);
  const p = pipelineText(m.imports.lang);
  const courses = list.ok ? list.body.items : [];
  const c = courses.find((x) => x.courseId === q.course) ?? newest(courses);
  const review =
    c === undefined
      ? undefined
      : await collectPages(
          (after) =>
            callAdmin<S['CmsReviewPage'], Args>(listReview as Get, `/cms/courses/${c.courseId}/review?limit=50${after === undefined ? '' : `&cursor=${encodeURIComponent(after)}`}`, {}, { params: Promise.resolve({ courseId: c.courseId }) }),
          REVIEW_PAGES,
        );
  const groups = [...admin.groups];
  const roles = { editor: hasAdminGroup({ adminId: admin.adminId, groups }, ['cms-editor']), reviewer: hasAdminGroup({ adminId: admin.adminId, groups }, ['cms-reviewer']) };
  const link = (extra: Record<string, string>) => `/content?${new URLSearchParams({ ...(cursor === undefined ? {} : { cursor }), ...(c === undefined ? {} : { course: c.courseId }), ...extra })}`;
  return (
    <>
      <PageHeader
        title={p.title}
        crumb={p.crumb}
        {...(c === undefined ? {} : { meta: `${c.title.en} / ${c.title.sv}` })}
        actions={
          <>
            {c === undefined ? null : <Link href={`/content/import?course=${c.courseId}`}>{m.imports.title}</Link>}
            <Link href="/content/questions">{m.questionBank}</Link>
          </>
        }
      />
      <Notice notice={outcome(m, q)} />
      {q.ref === undefined ? null : (
        <p>
          {m.auditRef} <code>{q.ref}</code>
        </p>
      )}
      {!list.ok ? (
        <p role="alert" className="qo-error">
          {m.loadFailed}
        </p>
      ) : c === undefined ? (
        <p>{m.noCourses}</p>
      ) : (
        <>
          {courses.length < 2 ? null : (
          <nav aria-label={p.coursesNav}>
            <ul className="qp-switch">
              {courses.map((x) => (
                <li key={x.courseId}>
                  <Link href={`/content?${new URLSearchParams({ ...(cursor === undefined ? {} : { cursor }), course: x.courseId })}`} aria-current={x.courseId === c.courseId ? 'true' : undefined}>
                    {x.title.en} / {x.title.sv}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          )}
          {review === undefined || review.failed ? (
            <p role="alert" className="qo-error">
              {p.loadFailed}
            </p>
          ) : (
            <Pipeline course={c} entries={review.items} more={review.more} roles={roles} m={m} p={p} />
          )}
          <section key={c.courseId} className="qp-card" aria-labelledby={`course-${c.courseId}`}>
            <h2>{p.structure}</h2>
            <p className="qa-muted">{p.structureHint}</p>
            <h3 id={`course-${c.courseId}`}>
              <span lang="en">{c.title.en}</span> / <span lang="sv">{c.title.sv}</span> <span className="qa-muted">({m.states[c.state] ?? c.state})</span>
            </h3>
            {c.chapters.map((ch, i) => (
              <div key={i}>
                <h4>
                  {m.chapter} {i + 1}: {ch.title.en} / {ch.title.sv}
                </h4>
                <LessonList course={c} show={(id) => ch.lessonIds.includes(id)} m={m} />
                <details>
                  <summary>
                    {m.editChapter}
                    <span className="qo-sr">
                      : {ch.title.en} / {ch.title.sv}
                    </span>
                  </summary>
                  <ChapterForm key={c.updatedAt} course={c} index={i} m={m} />
                </details>
              </div>
            ))}
            {c.lessons.every((l) => inChapter(c, l.lessonId)) ? null : (
              <>
                <h4>{c.chapters.length === 0 ? m.lessons : m.outsideChapters}</h4>
                <LessonList course={c} show={(id) => !inChapter(c, id)} m={m} />
              </>
            )}
            <p>
              <Link href={`/content/questions?course=${c.courseId}`}>{m.newExamQuestion}</Link>{' '}
              <Link href={`/content/exam-templates?course=${c.courseId}`}>{m.examTemplates}</Link>{' '}
              <Link href={`/content/import?course=${c.courseId}`}>{m.imports.title}</Link>{' '}
              <Link href={`/content/review?course=${c.courseId}`}>{m.batch.link}</Link>
            </p>
            <details>
              <summary>{m.editCourse}</summary>
              <EditCourseForm key={c.updatedAt} course={c} m={m} />
            </details>
            <details>
              <summary>{m.newChapter}</summary>
              <ChapterForm key={c.updatedAt} course={c} m={m} />
            </details>
            <details open={c.topics.some((t) => t.topicId === q.topic)}>
              <summary>
                {m.topics} ({c.topics.length})
              </summary>
              <p>{m.topicsHint}</p>
              <ul>
                {c.topics.map((t) => (
                  <li key={t.topicId} id={`topic-${t.topicId}`}>
                    <span lang="en">{t.title.en}</span> / <span lang="sv">{t.title.sv}</span>{' '}
                    <Link href={`${link({ topic: t.topicId })}#topic-${t.topicId}`}>
                      {m.editTopic}
                      <span className="qo-sr">
                        : {t.title.en} / {t.title.sv}
                      </span>
                    </Link>
                    {t.buildsOn?.length ? (
                      <p className="qa-muted">
                        {m.buildsOn}: {c.topics.filter((x) => t.buildsOn?.includes(x.topicId)).map((x) => `${x.title.en} / ${x.title.sv}`).join('; ')}
                      </p>
                    ) : null}
                    {/* One form at a time: with 50 topics, all of them hold 2,450 boxes. */}
                    {q.topic === t.topicId ? <TopicForm key={JSON.stringify([t.title, t.buildsOn])} course={c} topic={t} cursor={cursor} m={m} /> : null}
                  </li>
                ))}
              </ul>
              <TopicForm course={c} cursor={cursor} m={m} />
            </details>
            <details>
              <summary>{m.newLesson}</summary>
              <CreateForm key={c.updatedAt} kind="lesson" course={c} label={m.newLesson} m={m} />
            </details>
          </section>
        </>
      )}
      <section className="qp-card" aria-labelledby="ct-new-course">
        <h2 id="ct-new-course">{p.newCourse}</h2>
        <CreateForm kind="course" label={m.newCourse} m={m} />
      </section>
      <details>
        <summary>{p.tools}</summary>
        <form action="/content" className="qo-form" role="search">
          <label>
            {m.itemId}
            <input name="open" required pattern="[0-9A-HJKMNP-TV-Z]{26}" maxLength={26} autoComplete="off" spellCheck={false} />
          </label>
          <button type="submit">{m.open}</button>
        </form>
      </details>
      <p>
        {cursor === undefined ? null : <Link href="/content">{m.firstPage}</Link>}{' '}
        {list.ok && list.body.nextCursor !== null ? <Link href={`/content?cursor=${encodeURIComponent(list.body.nextCursor)}`}>{m.nextPage}</Link> : null}
      </p>
    </>
  );
}
