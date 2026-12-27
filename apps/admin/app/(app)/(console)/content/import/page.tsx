import type { AdminComponents } from '@qmath/contracts/api';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { GET as getCourse } from '../../../../api/admin/v1/cms/courses/[courseId]/route';
import { ImportFiles } from '../../../../../features/cms/import';
import { cmsMessages } from '../../../../../features/cms/messages';
import { callAdmin, requireSection } from '../../../../../features/ops/admin-call';
import '../../../../../features/ops/ops.css';
import '../../../../../features/cms/cms.css';

/** The import action runs in this page's function, so it gets the admin routes' `maxDuration` (api.md §2.8). */
export const maxDuration = 30;

type Args = [{ params: Promise<Record<string, string>> }];
type Get = (request: Request, ...args: Args) => Promise<Response>;

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/** Creates drafts in one course from the text files its authors write (docs/operations/authoring-guide.md). */
export default async function ImportPage({ searchParams }: { searchParams: Promise<{ course?: string }> }) {
  const { title } = await requireSection('content');
  const q = await searchParams;
  const course = typeof q.course === 'string' && ULID.test(q.course) ? q.course : undefined;
  if (course === undefined) redirect('/content');
  const [m, info] = await Promise.all([
    cmsMessages(),
    callAdmin<AdminComponents['schemas']['CmsCourse'], Args>(getCourse as Get, `/cms/courses/${course}`, {}, { params: Promise.resolve({ courseId: course }) }),
  ]);
  const topics = info.ok ? info.body.topics : [];
  const named = (ids: string[] = []) => topics.filter((t) => ids.includes(t.topicId)).map((t) => t.title);
  return (
    <>
      <p>
        <Link href="/content">{title}</Link>
      </p>
      <h1>
        {m.imports.title}
        {info.ok ? (
          <>
            {': '}
            <span lang="en">{info.body.title.en}</span> / <span lang="sv">{info.body.title.sv}</span>
          </>
        ) : null}
      </h1>
      <p>{m.imports.intro}</p>
      {info.ok ? (
        <ImportFiles
          courseId={course}
          course={{ chapters: info.body.chapters.map((c) => c.title), topics: topics.map((t) => ({ ...t.title, buildsOn: named(t.buildsOn) })), lessons: info.body.lessons.map((l) => l.title) }}
          m={m}
        />
      ) : (
        <p role="alert" className="qo-error">
          {m.loadFailed}
        </p>
      )}
    </>
  );
}
