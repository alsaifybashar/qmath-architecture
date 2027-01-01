import { ScrollTable } from '../../components/ui/ui';
import type { AdminComponents } from '@qmath/contracts/api';
import { LessonBody, splitBody } from '@qmath/render';
import Link from 'next/link';
import { cmsAction } from './actions';
import { BookSections } from './book-sections';
import { findSection } from './books';
import { publishText } from './error-text';
import { topicCycle } from './import-plan';
import type { CmsMessages } from './messages';
import { Refresh } from './refresh';

type S = AdminComponents['schemas'];

function CodeField({ m }: { m: CmsMessages }) {
  return (
    <label>
      {m.code}
      <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required />
    </label>
  );
}

/** A plain form posting to the Server Action, so the workflow works without client JavaScript. */
export function WorkflowForm({ action, itemId, version, label, m }: { action: string; itemId: string; version?: number; label: string; m: CmsMessages }) {
  return (
    <form action={cmsAction} className="qo-form">
      <input type="hidden" name="action" value={action} />
      <input type="hidden" name="itemId" value={itemId} />
      {version === undefined ? null : <input type="hidden" name="version" value={version} />}
      {action === 'reject' ? (
        <label>
          {m.comments}
          <textarea name="comments" required maxLength={2000} rows={3} />
        </label>
      ) : null}
      {action === 'submit' ? null : <CodeField m={m} />}
      <button type="submit">{label}</button>
    </form>
  );
}

/** Bilingual title fields for a new course, or a new lesson in `course`. */
export function CreateForm({ kind, course, label, m }: { kind: 'course' | 'lesson'; course?: S['CmsCourse']; label: string; m: CmsMessages }) {
  const chapters = course?.chapters ?? [];
  return (
    <form action={cmsAction} className="qo-form" aria-label={label}>
      <input type="hidden" name="action" value={kind} />
      {course === undefined ? null : (
        <>
          <input type="hidden" name="courseId" value={course.courseId} />
          <input type="hidden" name="updatedAt" value={course.updatedAt} />
        </>
      )}
      <label>
        {m.titleEn}
        <input name="titleEn" required maxLength={200} lang="en" />
      </label>
      <label>
        {m.titleSv}
        <input name="titleSv" required maxLength={200} lang="sv" />
      </label>
      {chapters.length === 0 ? null : (
        <label>
          {m.chapter}
          <select name="chapterIndex">
            {chapters.map((ch, i) => (
              <option key={i} value={i}>
                {i + 1}: {ch.title.en} / {ch.title.sv}
              </option>
            ))}
            <option value="">{m.noChapter}</option>
          </select>
        </label>
      )}
      <button type="submit">{label}</button>
    </form>
  );
}

const lessonTitle = (l: S['CmsCourse']['lessons'][number]) => (l.title.en === '' && l.title.sv === '' ? l.lessonId : `${l.title.en} / ${l.title.sv}`);

/** The lessons of `course` that `show` accepts, numbered by their place in the whole course. */
export function LessonList({ course, show, m }: { course: S['CmsCourse']; show: (lessonId: string) => boolean; m: CmsMessages }) {
  return (
    <ol>
      {course.lessons.map((l, i) =>
        show(l.lessonId) ? (
          <li key={l.lessonId} value={i + 1}>
            <Link href={`/content/items/${l.lessonId}`}>{lessonTitle(l)}</Link>{' '}
            <Link href={`/content/questions?course=${course.courseId}&lesson=${l.lessonId}`}>
              {m.newExercise}
              <span className="qo-sr">: {lessonTitle(l)}</span>
            </Link>
          </li>
        ) : null,
      )}
    </ol>
  );
}

/** A new chapter, or the chapter at `index`: its titles, its place and its lessons. */
export function ChapterForm({ course, index, m }: { course: S['CmsCourse']; index?: number; m: CmsMessages }) {
  const chapter = index === undefined ? undefined : course.chapters[index];
  const hint = `chapter-hint-${course.courseId}-${index ?? 'new'}`;
  const places = course.chapters.length + (index === undefined ? 1 : 0);
  return (
    <form action={cmsAction} className="qo-form" aria-label={chapter === undefined ? m.newChapter : `${m.editChapter}: ${chapter.title.en} / ${chapter.title.sv}`} aria-describedby={hint}>
      <input type="hidden" name="action" value="chapter" />
      <input type="hidden" name="courseId" value={course.courseId} />
      <input type="hidden" name="updatedAt" value={course.updatedAt} />
      {index === undefined ? null : <input type="hidden" name="chapterIndex" value={index} />}
      <label>
        {m.titleEn}
        <input name="titleEn" required maxLength={200} lang="en" defaultValue={chapter?.title.en} />
      </label>
      <label>
        {m.titleSv}
        <input name="titleSv" required maxLength={200} lang="sv" defaultValue={chapter?.title.sv} />
      </label>
      <label>
        {m.chapterPlace}
        <input name="place" type="number" required min={1} max={places} defaultValue={(index ?? places - 1) + 1} />
      </label>
      {course.lessons.length === 0 ? null : (
        <fieldset>
          <legend>{m.chapterLessons}</legend>
          {course.lessons.map((l) => {
            const other = course.chapters.findIndex((c, i) => i !== index && c.lessonIds.includes(l.lessonId));
            return (
              <label key={l.lessonId}>
                <span>
                  <input type="checkbox" name="lessonIds" value={l.lessonId} defaultChecked={chapter?.lessonIds.includes(l.lessonId) === true} /> {lessonTitle(l)}
                  {other === -1 ? null : (
                    <span className="qa-muted">
                      {' '}
                      ({m.chapter} {other + 1})
                    </span>
                  )}
                </span>
              </label>
            );
          })}
        </fieldset>
      )}
      <p id={hint}>{m.chapterHint}</p>
      <button type="submit">{m.saveChapter}</button>
    </form>
  );
}

/** A lesson's titles and its place among the course's lessons. */
export function EditLessonForm({ item, course, m }: { item: S['CmsItem']; course: S['CmsCourse']; m: CmsMessages }) {
  const place = course.lessons.findIndex((l) => l.lessonId === item.itemId) + 1;
  return (
    <form action={cmsAction} className="qo-form" aria-label={m.editLesson} aria-describedby="edit-lesson-hint">
      <input type="hidden" name="action" value="editLesson" />
      <input type="hidden" name="courseId" value={course.courseId} />
      <input type="hidden" name="lessonId" value={item.itemId} />
      <input type="hidden" name="shownPlace" value={place} />
      <label>
        {m.titleEn}
        <input name="titleEn" required maxLength={200} lang="en" defaultValue={item.title?.en} />
      </label>
      <label>
        {m.titleSv}
        <input name="titleSv" required maxLength={200} lang="sv" defaultValue={item.title?.sv} />
      </label>
      <label>
        {m.lessonPlace}
        <input name="place" type="number" required min={1} max={course.lessons.length} defaultValue={place} />
      </label>
      <p id="edit-lesson-hint">{m.editLessonHint}</p>
      <button type="submit">{m.saveLesson}</button>
    </form>
  );
}

/** A new topic of the course, or the names, the earlier topics and the sections of books of `topic`. */
export function TopicForm({ course, topic, cursor, m }: { course: S['CmsCourse']; topic?: S['CmsTopic']; cursor: string | undefined; m: CmsMessages }) {
  const ticked = topic?.buildsOn ?? [];
  const links = new Map(course.topics.map((t) => [t.topicId, t.buildsOn ?? []]));
  const others = topic === undefined ? [] : course.topics.filter((t) => t.topicId !== topic.topicId);
  // One that would close a cycle is left out; one that is ticked stays, so that the author can untick it.
  const offered = others.filter((t) => ticked.includes(t.topicId) || !topicCycle(new Map([...links, [topic?.topicId ?? '', [t.topicId]]]), topic?.topicId ?? ''));
  const hint = `builds-on-${topic?.topicId}`;
  return (
    <form action={cmsAction} className="qo-form" aria-label={topic === undefined ? m.newTopic : `${m.editTopic}: ${topic.title.en} / ${topic.title.sv}`}>
      <input type="hidden" name="action" value="topic" />
      <input type="hidden" name="courseId" value={course.courseId} />
      {cursor === undefined ? null : <input type="hidden" name="cursor" value={cursor} />}
      {topic === undefined ? null : (
        <>
          <input type="hidden" name="topicId" value={topic.topicId} />
          <input type="hidden" name="shownTitleEn" value={topic.title.en} />
          <input type="hidden" name="shownTitleSv" value={topic.title.sv} />
        </>
      )}
      <label>
        {m.topicEn}
        <input name="titleEn" required maxLength={200} lang="en" defaultValue={topic?.title.en} />
      </label>
      <label>
        {m.topicSv}
        <input name="titleSv" required maxLength={200} lang="sv" defaultValue={topic?.title.sv} />
      </label>
      {others.length === 0 ? null : (
        <fieldset aria-describedby={hint}>
          <legend>{m.buildsOn}</legend>
          <p id={hint}>
            {m.buildsOnHint} {offered.length === others.length ? null : m.buildsOnMissing}
          </p>
          <input type="hidden" name="shownBuildsOn" value={offered.flatMap((t) => (ticked.includes(t.topicId) ? [t.topicId] : [])).join(' ')} />
          {offered.map((t) => (
            <label key={t.topicId}>
              <span>
                <input type="checkbox" name="buildsOn" value={t.topicId} defaultChecked={ticked.includes(t.topicId)} /> <span lang="en">{t.title.en}</span> / <span lang="sv">{t.title.sv}</span>
              </span>
            </label>
          ))}
        </fieldset>
      )}
      {topic === undefined ? (
        <p className="qa-muted">{m.books.afterSave}</p>
      ) : (
        <BookSections
          key={JSON.stringify(topic.bookSections)}
          m={m.books}
          saved={(topic.bookSections ?? []).map((s) => {
            const now = findSection(s.bookId, s.sectionId);
            return { ...s, ...now, missing: now === undefined };
          })}
        />
      )}
      <button type="submit">{topic === undefined ? m.newTopic : m.saveTopic}</button>
    </form>
  );
}

/** The title and description of an existing course; the action sends its chapters and premium back unchanged. */
export function EditCourseForm({ course, m }: { course: S['CmsCourse']; m: CmsMessages }) {
  const hint = `edit-hint-${course.courseId}`;
  return (
    <form action={cmsAction} className="qo-form" aria-label={m.editCourse} aria-describedby={hint}>
      <input type="hidden" name="action" value="editCourse" />
      <input type="hidden" name="courseId" value={course.courseId} />
      <input type="hidden" name="updatedAt" value={course.updatedAt} />
      <label>
        {m.titleEn}
        <input name="titleEn" required maxLength={200} lang="en" defaultValue={course.title.en} />
      </label>
      <label>
        {m.titleSv}
        <input name="titleSv" required maxLength={200} lang="sv" defaultValue={course.title.sv} />
      </label>
      <label>
        {m.descriptionEn}
        <textarea name="descriptionEn" maxLength={2000} rows={3} lang="en" defaultValue={course.description?.en} />
      </label>
      <label>
        {m.descriptionSv}
        <textarea name="descriptionSv" maxLength={2000} rows={3} lang="sv" defaultValue={course.description?.sv} />
      </label>
      <p id={hint}>{m.editCourseHint}</p>
      <button type="submit">{m.saveCourse}</button>
    </form>
  );
}

/**
 * The history, newest first, with the step each role may take next. The routes enforce the states, the roles and
 * reviewer ≠ author (except the only active admin, ADR-0054); the buttons only follow them.
 */
export function VersionHistory({ itemId, versions, editor, reviewer, m }: { itemId: string; versions: S['CmsVersion'][]; editor: boolean; reviewer: boolean; m: CmsMessages }) {
  return (
    <ScrollTable label={m.history}>
    <table className="qo-table">
      <caption>{m.history}</caption>
      <thead>
        <tr>
          <th scope="col">{m.version}</th>
          <th scope="col">{m.locale}</th>
          <th scope="col">{m.state}</th>
          <th scope="col">{m.changeNote}</th>
          <th scope="col">{m.created}</th>
          <th scope="col">
            <span className="qo-sr">{m.open}</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {versions.map((v) => (
          <tr key={`${v.version}-${v.locale}`}>
            <th scope="row">{v.version}</th>
            <td>{m.locales[v.locale] ?? v.locale}</td>
            <td>{m.states[v.state] ?? v.state}</td>
            <td>{v.changeNote}</td>
            <td>
              <time dateTime={v.createdAt}>{v.createdAt}</time>
              {v.authorId === undefined ? null : (
                <>
                  {' '}
                  <span className="qa-muted">
                    {m.author} <code>{v.authorId}</code>
                  </span>
                </>
              )}
            </td>
            <td>
              <Link href={`/content/items/${itemId}?from=${v.version}`}>{m.edit}</Link>{' '}
              <Link href={`/content/items/${itemId}?preview=${v.version}`}>{m.preview}</Link>
              {editor && v.state === 'draft' ? <WorkflowForm action="submit" itemId={itemId} version={v.version} label={m.submit} m={m} /> : null}
              {reviewer && v.state === 'review' ? (
                <>
                  <WorkflowForm action="approve" itemId={itemId} version={v.version} label={m.approve} m={m} />
                  <WorkflowForm action="reject" itemId={itemId} version={v.version} label={m.reject} m={m} />
                </>
              ) : null}
              {reviewer && v.state === 'approved' ? <WorkflowForm action="publish" itemId={itemId} version={v.version} label={m.publish} m={m} /> : null}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
    </ScrollTable>
  );
}

/** The route's sanitised HTML, with each widget placed where its `{{widget:N}}` paragraph stands, as students see it. */
export function SavedPreview({ preview, locale, m }: { preview: S['CmsPreview']; locale: 'en' | 'sv' | undefined; m: CmsMessages }) {
  const widgets = preview.widgets ?? [];
  return (
    <section aria-labelledby="qc-saved" className="qc-preview" lang={locale}>
      <h2 id="qc-saved">
        {m.previewOf} {preview.version}
      </h2>
      <div className="qm-lesson-body">
        {splitBody(preview.html, widgets.length).map((part, i) =>
          'html' in part ? (
            <div key={i} dangerouslySetInnerHTML={{ __html: part.html }} />
          ) : (
            <LessonBody key={i} markdown="" widgets={[widgets[part.widget]]} locale={locale ?? 'en'} preview />
          ),
        )}
      </div>
    </section>
  );
}

/** The item's latest publish: running (the page follows it), live, or failed with the reason. */
export function PublishJob({ job, m }: { job: NonNullable<S['CmsItem']['publishJob']>; m: CmsMessages }) {
  const failed = job.status === 'failed';
  const running = !failed && job.status !== 'succeeded';
  return (
    <p role={failed ? 'alert' : 'status'} className={failed ? 'qo-error' : running ? undefined : 'qo-ok'}>
      {m.version} {job.version}: {publishText(m, job)}
      {running ? (
        <>
          {' '}
          {m.jobWait}
          <FollowPublish />
        </>
      ) : null}
    </p>
  );
}

/** Five minutes: the publisher retries a job up to five times, a minute apart. */
export const FollowPublish = () => <Refresh seconds={10} times={30} />;
