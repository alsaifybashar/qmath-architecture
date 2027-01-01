import type { AdminComponents } from '@qmath/contracts/api';
import Link from 'next/link';
import { StatusBadge } from '../../components/ui/ui';
import { BATCH_MAX } from './batch-limits';
import { findSection } from './books';
import { entryTitle } from './error-text';
import type { CmsMessages } from './messages';
import {
  GROUPS, LOCALES, STATES, actionKeys, checklist, countByGroup, failures, keyOf, lessonRows, nextAction, rowHint, visibility,
  type Entry, type Step,
} from './pipeline';
import { LessonsTable, NextStepForm } from './pipeline-actions';
import type { PipelineMessages } from './pipeline-messages';
import { PipelineBar, countWords } from './pipeline-parts';

type Course = AdminComponents['schemas']['CmsCourse'];

interface Props {
  course: Course;
  entries: Entry[];
  /** More versions exist than were read. */
  more: boolean;
  roles: { editor: boolean; reviewer: boolean };
  m: CmsMessages;
  p: PipelineMessages;
}

const LESSON_CAP = 100;
const names = (entries: Entry[]) => Object.fromEntries(entries.map((e) => [keyOf(e), `${entryTitle(e)} (${e.locales.join(', ')})`]));
const reviewHref = (course: string, step?: Step) => `/content/review?course=${course}${step === undefined ? '' : `&step=${step}`}`;

/** The pipeline of one course: steps, the next step, what students see, the bars, failures and the lessons. */
export function Pipeline({ course, entries, more, roles, m, p }: Props) {
  const counts = countByGroup(entries);
  const steps = checklist(course, counts);
  const next = nextAction(counts, more);
  const open = GROUPS.reduce((n, g) => n + counts[g].approved + counts[g].failed + counts[g].publishing, 0);
  const toReview = GROUPS.reduce((n, g) => n + counts[g].draft + counts[g].review, 0);
  const keys = actionKeys(entries, next, BATCH_MAX);
  const step: Step | undefined = next.kind === 'submit' || next.kind === 'approve' || next.kind === 'publish' ? next.kind : undefined;
  const allowed = step === undefined ? false : step === 'submit' ? roles.editor : roles.reviewer;
  const failed = failures(entries);
  const broken = course.topics.filter((t) => t.bookSections?.some((s) => !findSection(s.bookId, s.sectionId)));
  const rows = lessonRows(course, entries);
  const stepSub = {
    create: p.stepSub.create,
    import: p.stepSub.import(course.lessons.length),
    review: p.stepSub.review(toReview),
    publish: p.stepSub.publish(open, course.state === 'published'),
  };
  // Lessons can be ticked only when the next step is for lessons (or for every type, as submit and approve are).
  const tickStep = step === undefined || (step === 'publish' && next.kind === 'publish' && next.group !== 'lesson') ? undefined : step;
  const label = step === undefined ? '' : p.next.button[step](keys.length);

  return (
    <div className="qp-stack">
      <ol aria-label={p.stepsLabel} className="qp-steps">
        {(['create', 'import', 'review', 'publish'] as const).map((id, i) => (
          <li key={id} className="qp-step" data-state={steps[id]} aria-current={steps[id] === 'now' ? 'step' : undefined}>
            <span className="qp-mark" aria-hidden="true">
              {steps[id] === 'done' ? '✓' : i + 1}
            </span>
            <div>
              <strong>{p.steps[id]}</strong>
              <small>
                {p.stepMarks[steps[id]]}: {stepSub[id]}
              </small>
            </div>
          </li>
        ))}
      </ol>

      <div className="qp-cols">
        <section className="qp-card qp-next" aria-labelledby="qp-next">
          <h2 id="qp-next">{p.next.label}</h2>
          {steps.import === 'now' ? (
            <>
              <h3>{p.next.importFirst}</h3>
              <p>{p.next.note.importFirst}</p>
              <Link href={`/content/import?course=${course.courseId}`} className="qa-primary qp-linkbtn">
                {p.next.importLink}
              </Link>
            </>
          ) : (
            <>
              <h3>
                {next.kind === 'publish' ? p.next.publish(next.count, next.group, next.atLeast === true) : next.kind === 'idle' || next.kind === 'unknown' ? p.next[next.kind] : p.next[next.kind](next.count, next.atLeast === true)}
              </h3>
              <p>{p.next.note[next.kind]}</p>
              {step === undefined ? null : !allowed ? (
                <p className="qp-fine">{p.next.noRole(step === 'submit' ? 'cms-editor' : 'cms-reviewer')}</p>
              ) : (
                <>
                  <NextStepForm course={course.courseId} step={step} keys={keys} label={label} names={names(entries)} m={m} />
                  <p className="qp-fine">
                    {step === 'submit' ? null : p.next.code} {keys.length < ('count' in next ? next.count : 0) ? p.next.more(keys.length) : null}
                  </p>
                </>
              )}
              <p className="qp-fine">
                <Link href={reviewHref(course.courseId, step)}>{p.next.fullList}</Link>
              </p>
            </>
          )}
        </section>

        <section className="qp-card" aria-labelledby="qp-visible">
          <h2 id="qp-visible">{p.visible.label}</h2>
          {LOCALES.map((l) => {
            const v = visibility(course, entries, l);
            return (
              <div key={l} className="qp-lang">
                <StatusBadge tone={v.hidden ? 'warn' : 'neutral'}>{v.hidden ? p.visible.hidden : p.visible.unknown}</StatusBadge>
                <div lang={l}>
                  <strong>{p.visible.langs[l]}</strong>
                  <span className="qp-fine">
                    {v.hidden ? p.visible.hiddenNote : p.visible.unknownNote} {v.ready > 0 ? p.visible.ready(v.ready) : null} {v.publishing > 0 ? p.visible.publishing(v.publishing) : null}
                  </span>
                </div>
              </div>
            );
          })}
          <p className="qp-fine">{p.visible.cache}</p>
        </section>
      </div>

      {failed.length === 0 ? null : (
        <section role="alert" className="qp-alert" aria-labelledby="qp-failed">
          <div>
            <strong id="qp-failed">✕ {p.failed.title(failed.length)}</strong>
            <ul>
              {failed.map((e) => {
                const code = e.publishJob?.error ?? 'PUBLISH_ERROR';
                const reason = m.publishErrors[Object.hasOwn(m.publishErrors, code) ? code : 'PUBLISH_ERROR'] as string;
                return (
                  <li key={keyOf(e)}>
                    <Link href={`/content/items/${e.itemId}`}>{entryTitle(e)}</Link> ({e.locales.map((l) => m.locales[l]).join(', ')}), {m.version} {e.version}. {reason} {p.failed.code}: <code>{code}</code>
                  </li>
                );
              })}
            </ul>
            <span>{p.failed.note}</span>
          </div>
          <div className="qp-alert-actions">
            <Link href={reviewHref(course.courseId, 'publish')}>{p.failed.retry}</Link>
          </div>
        </section>
      )}

      {broken.length === 0 ? null : (
        <section className="qp-card" aria-labelledby="qp-books">
          <h2 id="qp-books">{m.books.legend}</h2>
          <p>
            <StatusBadge tone="warn">{m.books.gone}</StatusBadge> {m.books.missingTitle}
          </p>
          <ul>
            {broken.map((t) => (
              <li key={t.topicId}>
                <span lang="en">{t.title.en}</span> / <span lang="sv">{t.title.sv}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="qp-card" aria-labelledby="qp-pipeline">
        <h2 id="qp-pipeline">{p.pipeline.label}</h2>
        <ul aria-label={p.pipeline.legend} className="qp-legend">
          {STATES.map((s) => (
            <li key={s}>
              <span aria-hidden="true" className={`qp-swatch qp-swatch-${s}`} />
              {p.pipeline.states[s]}
            </li>
          ))}
        </ul>
        <ul className="qp-rows">
          {GROUPS.map((g) => {
            const c = counts[g];
            const total = STATES.reduce((n, s) => n + c[s], 0);
            const hint = rowHint(counts, g);
            const words = countWords(c, p);
            const act = 'waitsFor' in hint ? p.pipeline.hint.locked[hint.waitsFor] : 'count' in hint ? p.pipeline.hint[hint.kind](hint.count) : p.pipeline.hint[hint.kind];
            return (
              <li key={g} className="qp-row">
                <div className="qp-row-name">
                  <strong>{p.pipeline.groups[g]}</strong>
                  <small>{p.pipeline.versions(total)}</small>
                </div>
                <PipelineBar counts={c} label={p.pipeline.barLabel(p.pipeline.groups[g], words)} />
                <div className="qp-row-words">{words}</div>
                <div className="qp-row-act">{act}</div>
              </li>
            );
          })}
        </ul>
        <p className="qp-fine">
          {p.pipeline.liveNote} {more ? p.pipeline.more : null}
        </p>
      </section>

      <section className="qp-card qp-lessons" aria-labelledby="qp-lessons">
        <header>
          <h2 id="qp-lessons">{p.lessons.label}</h2>
          <span className="qp-fine">{p.lessons.showing(Math.min(rows.length, LESSON_CAP), rows.length)}</span>
        </header>
        <p className="qp-fine">
          {step === undefined
            ? p.lessons.noSelect
            : !allowed
              ? p.next.noRole(step === 'submit' ? 'cms-editor' : 'cms-reviewer')
              : tickStep === undefined
                ? p.lessons.otherType
                : p.lessons.help(p.next.stepName[tickStep])}{' '}
          {rows.length > LESSON_CAP ? p.lessons.tooMany(LESSON_CAP) : null}
        </p>
        <LessonsTable course={course.courseId} rows={rows.slice(0, LESSON_CAP)} step={allowed ? tickStep : undefined} allowed={allowed} names={names(entries)} m={m} />
        <p className="qp-fine">{p.lessons.liveNote}</p>
      </section>
    </div>
  );
}
