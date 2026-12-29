import type { AdminComponents } from '@qmath/contracts/api';
import { hasAdminGroup } from '@qmath/authz';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { GET as getCourse } from '../../../../api/admin/v1/cms/courses/[courseId]/route';
import { GET as listReview } from '../../../../api/admin/v1/cms/courses/[courseId]/review/route';
import { ReviewTable, type ReviewStep } from '../../../../../features/cms/batch';
import { BATCH_MAX } from '../../../../../features/cms/batch-limits';
import { entryTitle, publishText } from '../../../../../features/cms/error-text';
import { cmsMessages } from '../../../../../features/cms/messages';
import { pipelineText } from '../../../../../features/cms/pipeline-messages';
import { PageHeader } from '../../../../../components/ui/ui';
import { FollowPublish } from '../../../../../features/cms/views';
import { callAdmin, requireSection } from '../../../../../features/ops/admin-call';
import '../../../../../features/cms/pipeline.css';
import '../../../../../features/ops/ops.css';

/** The batch action runs in this page's function, so it gets the admin routes' `maxDuration` (api.md §2.8). */
export const maxDuration = 30;

type S = AdminComponents['schemas'];
type Args = [{ params: Promise<Record<string, string>> }];
type Get = (request: Request, ...args: Args) => Promise<Response>;

const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
/** `itemId.version`, as the batch names a version. */
const ENTRY = /^[0-9A-HJKMNP-TV-Z]{26}\.[1-9]\d{0,8}$/;
const STEPS: readonly ReviewStep[] = ['submit', 'approve', 'publish'];

/**
 * What one course still needs before students see it, in publish order. `?step=` narrows it to one next step, which can
 * then run for many versions at once; `?watch=` follows the versions the last publish queued.
 */
export default async function ReviewPage({ searchParams }: { searchParams: Promise<{ course?: string; step?: string; cursor?: string; watch?: string }> }) {
  const { admin, title } = await requireSection('content');
  const q = await searchParams;
  const course = typeof q.course === 'string' && ULID.test(q.course) ? q.course : undefined;
  if (course === undefined) redirect('/content');
  const step = STEPS.find((s) => s === q.step);
  const cursor = typeof q.cursor === 'string' ? q.cursor : undefined;
  const watched = typeof q.watch === 'string' ? q.watch.split(',').filter((key) => ENTRY.test(key)).slice(0, BATCH_MAX) : [];
  const args = { params: Promise.resolve({ courseId: course }) };
  const review = (query: string) => callAdmin<S['CmsReviewPage'], Args>(listReview as Get, `/cms/courses/${course}/review?limit=${BATCH_MAX}${query}`, {}, args);
  const first = `/content/review?course=${course}${step === undefined ? '' : `&step=${step}`}`;
  const [m, info, list, watch] = await Promise.all([
    cmsMessages(),
    callAdmin<S['CmsCourse'], Args>(getCourse as Get, `/cms/courses/${course}`, {}, args),
    review(`${step === undefined ? '' : `&step=${step}`}${cursor === undefined ? '' : `&cursor=${encodeURIComponent(cursor)}`}`),
    watched.length === 0 ? undefined : review(`&versions=${watched.join(',')}`),
  ]);
  const p = pipelineText(m.imports.lang);
  const roles = { adminId: admin.adminId, groups: [...admin.groups] };
  const allowed = step !== undefined && hasAdminGroup(roles, [step === 'submit' ? 'cms-editor' : 'cms-reviewer']);
  const rows = list.ok ? list.body.items : [];
  const jobs = (watch?.ok === true ? watch.body.items : []).flatMap((e) => (e.publishJob === undefined ? [] : [{ ...e, publishJob: e.publishJob }]));
  const running = [...rows, ...jobs].some((e) => e.publishJob?.status === 'queued' || e.publishJob?.status === 'running');
  const count = (...statuses: string[]) => jobs.filter((e) => statuses.includes(e.publishJob.status)).length;

  return (
    <>
      <PageHeader
        title={m.batch.title}
        crumb={`${title} / ${p.title}`}
        {...(info.ok ? { meta: `${info.body.title.en} / ${info.body.title.sv}` } : {})}
        actions={<Link href={`/content?course=${course}`}>{p.title}</Link>}
      />
      <nav aria-label={m.batch.steps} className="qp-switch">
        {[undefined, ...STEPS].map((s) => (
          <span key={s ?? 'all'}>
            <Link href={`/content/review?course=${course}${s === undefined ? '' : `&step=${s}`}`} aria-current={s === step ? 'page' : undefined}>
              {s === undefined ? m.batch.all : m[s]}
            </Link>{' '}
          </span>
        ))}
      </nav>
      <p>
        {step === undefined ? `${m.batch.chooseStep} ` : null}
        {m.batch.order}
      </p>
      {running ? (
        <p>
          {m.jobWait}
          <FollowPublish key={q.watch} />
        </p>
      ) : null}
      {jobs.length === 0 ? null : (
        <section aria-labelledby="publishing">
          <h2 id="publishing">{m.batch.publishing}</h2>
          <p role="status">
            {m.batch.nowRunning}: {count('queued', 'running')}. {m.batch.live}: {count('succeeded')}. {m.batch.failed}: {count('failed')}.
          </p>
          <ul>
            {jobs.map((e) => (
              <li key={`${e.itemId}.${e.version}`} className={e.publishJob.status === 'failed' ? 'qo-error' : e.publishJob.status === 'succeeded' ? 'qo-ok' : undefined}>
                <Link href={`/content/items/${e.itemId}`}>{entryTitle(e)}</Link> ({e.locales.map((l) => m.locales[l]).join(', ')}): {publishText(m, e.publishJob)}
              </li>
            ))}
          </ul>
        </section>
      )}
      {list.ok ? (
        // The step and page in the key: ticks never carry over to another step.
        <ReviewTable key={`${step ?? ''}.${cursor ?? ''}`} rows={rows} course={course} step={allowed ? step : undefined} base={`${first}${cursor === undefined ? '' : `&cursor=${encodeURIComponent(cursor)}`}`} m={m} />
      ) : (
        <p role="alert" className="qo-error">
          {m.loadFailed}
        </p>
      )}
      <p>
        {cursor === undefined ? null : <Link href={first}>{m.batch.first}</Link>}{' '}
        {list.ok && list.body.nextCursor !== null ? <Link href={`${first}&cursor=${encodeURIComponent(list.body.nextCursor)}`}>{m.batch.next}</Link> : null}
      </p>
    </>
  );
}
