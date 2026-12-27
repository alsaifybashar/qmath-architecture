import type { AdminComponents } from '@qmath/contracts/api';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { GET as listCourses } from '../../../api/admin/v1/cms/courses/route';
import { cmsMessages, outcome } from '../../../../features/cms/messages';
import { ChapterForm, CreateForm, EditCourseForm, LessonList, TopicForm } from '../../../../features/cms/views';
import { callAdmin, requireSection } from '../../../../features/ops/admin-call';
import { Notice } from '../../../../features/ops/views';
import '../../../../features/ops/ops.css';

type CmsCoursePage = AdminComponents['schemas']['CmsCoursePage'];

const inChapter = (course: CmsCoursePage['items'][number], lessonId: string) => course.chapters.some((ch) => ch.lessonIds.includes(lessonId));
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/**
 * Courses with their chapters and every lesson; exercises and exam items open by ID. Each route checks the role again.
 * A save only changes the query string, which keeps form state, so each course form is keyed by the course it shows.
 */
export default async function ContentPage({
  searchParams,
}: {
  searchParams: Promise<{ cursor?: string; open?: string; topic?: string; done?: string; error?: string; ref?: string }>;
}) {
  const { title } = await requireSection('content');
  const q = await searchParams;
  if (typeof q.open === 'string' && ULID.test(q.open.trim())) redirect(`/content/items/${q.open.trim()}`);
  const cursor = typeof q.cursor === 'string' ? q.cursor : undefined;
  const [m, list] = await Promise.all([
    cmsMessages(),
    callAdmin<CmsCoursePage, []>(listCourses, `/cms/courses${cursor === undefined ? '' : `?cursor=${encodeURIComponent(cursor)}`}`),
  ]);
  return (
    <>
      <h1>{title}</h1>
      <Notice notice={outcome(m, q)} />
      {q.ref === undefined ? null : (
        <p>
          {m.auditRef} <code>{q.ref}</code>
        </p>
      )}
      <form action="/content" className="qo-form" role="search">
        <label>
          {m.itemId}
          <input name="open" required pattern="[0-9A-HJKMNP-TV-Z]{26}" maxLength={26} autoComplete="off" spellCheck={false} />
        </label>
        <button type="submit">{m.open}</button>
      </form>
      <p>
        <Link href="/content/questions">{m.questionBank}</Link>
      </p>
      <h2>{m.newCourse}</h2>
      <CreateForm kind="course" label={m.newCourse} m={m} />
      <h2>{m.courses}</h2>
      {!list.ok ? (
        <p role="alert" className="qo-error">
          {m.loadFailed}
        </p>
      ) : list.body.items.length === 0 ? (
        <p>{m.noCourses}</p>
      ) : (
        list.body.items.map((c) => (
          <section key={c.courseId} aria-labelledby={`course-${c.courseId}`}>
            <h3 id={`course-${c.courseId}`}>
              <span lang="en">{c.title.en}</span> / <span lang="sv">{c.title.sv}</span>{' '}
              <span className="qa-muted">({m.states[c.state] ?? c.state})</span>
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
              <Link href={`/content/questions?course=${c.courseId}`}>{m.newExamQuestion}</Link>
              {' '}
              <Link href={`/content/exam-templates?course=${c.courseId}`}>{m.examTemplates}</Link>
              {' '}
              <Link href={`/content/import?course=${c.courseId}`}>{m.imports.title}</Link>
              {' '}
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
                    <Link href={`/content?${new URLSearchParams({ ...(cursor === undefined ? {} : { cursor }), topic: t.topicId })}#topic-${t.topicId}`}>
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
        ))
      )}
      <p>
        {cursor === undefined ? null : <Link href="/content">{m.firstPage}</Link>}{' '}
        {list.ok && list.body.nextCursor !== null ? <Link href={`/content?cursor=${encodeURIComponent(list.body.nextCursor)}`}>{m.nextPage}</Link> : null}
      </p>
    </>
  );
}
