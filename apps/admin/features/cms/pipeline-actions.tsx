'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useActionState, useEffect, useState } from 'react';
import { runBatch, type BatchState } from './actions';
import { batchReason } from './error-text';
import type { CmsMessages } from './messages';
import { LOCALES, type LessonRow, type Step } from './pipeline';
import { StateBadge } from './pipeline-parts';
import { pipelineText } from './pipeline-messages';

interface Shared {
  course: string;
  step: Step;
  names: Record<string, string>;
  m: CmsMessages;
}

/** Runs the existing batch action. A publish moves on to the review page, which follows the jobs it queued. */
function useBatch(course: string, step: Step) {
  const router = useRouter();
  const [state, run, running] = useActionState<BatchState, FormData>(runBatch, {});
  useEffect(() => {
    if (state.results === undefined) return;
    const queued = step === 'publish' ? state.results.filter((r) => r.ok).map((r) => r.entry) : [];
    if (queued.length > 0) router.replace(`/content/review?course=${course}&step=publish&watch=${queued.join(',')}`);
    else router.refresh();
    // Only a new result moves the page on.
  }, [state]);
  return { state, run, running };
}

function Outcome({ state, running, names, step, m }: { state: BatchState; running: boolean; names: Record<string, string>; step: Step; m: CmsMessages }) {
  const p = pipelineText(m.imports.lang);
  const results = state.results ?? [];
  const waiting = results.filter((r) => r.code === 'WAITING').length;
  const done = results.filter((r) => r.ok).length;
  const refused = results.filter((r) => !r.ok && r.code !== 'WAITING');
  if (!running && state.error === undefined && results.length === 0) return null;
  return (
    <div role="status" className="qp-outcome">
      {running ? <p>{p.bulk.working}</p> : null}
      {running && state.results === undefined ? null : state.error !== undefined ? (
        <p className="qo-error">{Object.hasOwn(m.errors, state.error) ? m.errors[state.error] : m.failed}</p>
      ) : results.length === 0 ? null : (
        <>
          <p>
            {p.bulk.done}: {done}. {p.bulk.failed}: {refused.length}. {p.bulk.left}: {waiting}.
          </p>
          <ul>
            {[...refused, ...results.filter((r) => r.code === 'WAITING')].map((r) => (
              <li key={r.entry}>
                <Link href={`/content/items/${r.entry.slice(0, 26)}`}>{names[r.entry] ?? r.entry}</Link>: {batchReason(m, r.code, r.missing, step)}
                {r.ref === undefined ? null : (
                  <>
                    {' '}
                    {m.auditRef} <code>{r.ref}</code>
                  </>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** The one main action of the page: the next step for these versions, with a code when the step needs one. */
export function NextStepForm({ keys, label, ...rest }: Shared & { keys: string[]; label: string }) {
  const { state, run, running } = useBatch(rest.course, rest.step);
  const p = pipelineText(rest.m.imports.lang);
  return (
    <form action={run} className="qp-nextform">
      <input type="hidden" name="step" value={rest.step} />
      {keys.map((k) => (
        <input key={k} type="hidden" name="entry" value={k} />
      ))}
      {rest.step === 'submit' ? null : (
        <label>
          {p.next.codeLabel}
          <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required />
        </label>
      )}
      <button type="submit" className="qa-primary" disabled={running}>
        {label}
      </button>
      <Outcome state={state} running={running} names={rest.names} step={rest.step} m={rest.m} />
    </form>
  );
}


/** Lessons with a state per language. Ticking runs the next step for the ticked ones; `step` undefined means none can be ticked. */
export function LessonsTable({ rows, step, allowed, ...rest }: Omit<Shared, 'step'> & { rows: LessonRow[]; step: Step | undefined; allowed: boolean }) {
  const { course, m, names } = rest;
  const p = pipelineText(m.imports.lang);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const { state, run, running } = useBatch(course, step ?? 'submit');
  const keysOf = (r: LessonRow | undefined): string[] =>
    r === undefined ? [] : LOCALES.flatMap((l) => (r.cells[l].step === step && r.cells[l].key !== undefined ? [r.cells[l].key as string] : []));
  const pickable = step === undefined || !allowed ? [] : rows.filter((r) => keysOf(r).length > 0);
  const chosen = pickable.filter((r) => ticked.has(r.lessonId));
  const count = chosen.reduce((n, r) => n + keysOf(r).length, 0);

  useEffect(() => {
    if (state.results === undefined) return;
    const settled = new Set(state.results.filter((r) => r.code !== 'WAITING').map((r) => r.entry));
    setTicked((t) => new Set([...t].filter((id) => !keysOf(rows.find((r) => r.lessonId === id)).some((k) => settled.has(k)))));
  }, [state]);

  const title = (r: LessonRow) => (r.title.en === '' && r.title.sv === '' ? r.lessonId : `${r.title.en} / ${r.title.sv}`);
  return (
    <form action={run}>
      <div className="qp-scroll">
        <table className="qo-table qp-table">
          <caption className="qo-sr">{p.lessons.label}</caption>
          <thead>
            <tr>
              <th scope="col">
                {pickable.length === 0 ? (
                  <span className="qo-sr">{p.lessons.select}</span>
                ) : (
                  <input
                    type="checkbox"
                    aria-label={p.lessons.selectAll}
                    checked={chosen.length === pickable.length}
                    disabled={running}
                    onChange={(e) => setTicked(new Set(e.target.checked ? pickable.map((r) => r.lessonId) : []))}
                  />
                )}
              </th>
              <th scope="col">{p.lessons.lesson}</th>
              <th scope="col">{p.lessons.chapter}</th>
              <th scope="col">{p.lessons.sv}</th>
              <th scope="col">{p.lessons.en}</th>
              <th scope="col">
                <span className="qo-sr">{p.lessons.actions}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const pick = pickable.includes(r);
              return (
                <tr key={r.lessonId} className={ticked.has(r.lessonId) && pick ? 'qp-picked' : undefined}>
                  <td>
                    {pick ? (
                      <input
                        type="checkbox"
                        aria-label={p.lessons.selectRow(title(r))}
                        checked={ticked.has(r.lessonId)}
                        disabled={running}
                        onChange={(e) => {
                          const next = new Set(ticked);
                          if (e.target.checked) next.add(r.lessonId);
                          else next.delete(r.lessonId);
                          setTicked(next);
                        }}
                      />
                    ) : null}
                    {pick && ticked.has(r.lessonId) ? keysOf(r).map((k) => <input key={k} type="hidden" name="entry" value={k} />) : null}
                  </td>
                  <th scope="row">
                    <Link href={`/content/items/${r.lessonId}`}>{title(r)}</Link>
                  </th>
                  <td>{r.chapter ?? <span className="qa-muted">–</span>}</td>
                  {LOCALES.map((l) => {
                    const cell = r.cells[l];
                    return (
                      <td key={l} lang={l === 'sv' ? 'sv' : 'en'}>
                        {cell.state === undefined ? <span className="qa-muted">{p.lessons.none}</span> : <StateBadge state={cell.state} p={p} />}
                      </td>
                    );
                  })}
                  <td>
                    <Link href={`/content/questions?course=${course}&lesson=${r.lessonId}`}>
                      {p.lessons.newExercise}
                      <span className="qo-sr">: {title(r)}</span>
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {step === undefined ? null : <input type="hidden" name="step" value={step} />}
      <Outcome state={state} running={running} names={names} step={step ?? 'submit'} m={m} />
      {count === 0 || step === undefined ? null : (
        <div className="qp-bulkbar">
          <span className="qp-bulkcount">{p.bulk.selected(count)}</span>
          {step === 'submit' ? null : (
            <label>
              {p.bulk.code}
              <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required />
            </label>
          )}
          <button type="submit" disabled={running}>
            {p.next.button[step](count)}
          </button>
          <button type="button" className="qp-link" onClick={() => setTicked(new Set())} disabled={running}>
            {p.bulk.clear}
          </button>
        </div>
      )}
    </form>
  );
}
