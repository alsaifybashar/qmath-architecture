'use client';

import { ScrollTable } from '../../components/ui/ui';
import type { AdminComponents } from '@qmath/contracts/api';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { startTransition, useActionState, useEffect, useState } from 'react';
import { runBatch, type BatchState } from './actions';
import { batchReason, entryTitle, publishText } from './error-text';
import type { CmsMessages } from './messages';
import { stateOf } from './pipeline';
import { StateBadge } from './pipeline-parts';
import { pipelineText } from './pipeline-messages';

type Entry = AdminComponents['schemas']['CmsReviewEntry'];
export type ReviewStep = 'submit' | 'approve' | 'publish';

const keyOf = (e: Entry) => `${e.itemId}.${e.version}`;
/** Where to check the content: the preview of a question or an exam template shows little more than its text, its form shows everything. */
const checkLink = (e: Entry, course: string, m: CmsMessages): [href: string, text: string] =>
  e.questionId !== undefined
    ? [`/content/questions?edit=${e.questionId}`, m.batch.question]
    : e.itemType === 'examTemplate'
      ? [`/content/exam-templates?course=${course}&edit=${e.itemId}`, m.batch.template]
      : [`/content/items/${e.itemId}?preview=${e.version}`, m.preview];
const isRunning = (e: Entry) => e.publishJob?.status === 'queued' || e.publishJob?.status === 'running';

/**
 * The review list. With a `step`, each row can be ticked and one press runs that step for the ticked rows in list order.
 * What a press did not reach stays ticked. `base` is this page's address, to follow the publishes it queued.
 */
export function ReviewTable({ rows, course, step, base, m }: { rows: Entry[]; course: string; step: ReviewStep | undefined; base: string; m: CmsMessages }) {
  const p = pipelineText(m.imports.lang);
  const router = useRouter();
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  // The rows of the last press: a row leaves the list once its step is done, and its result still needs a name.
  const [sent, setSent] = useState<Entry[]>([]);
  const [state, run, running] = useActionState<BatchState, FormData>(runBatch, {});
  const open = rows.filter((e) => !isRunning(e));
  const chosen = open.filter((e) => ticked.has(keyOf(e)));
  const results = state.results ?? [];
  const waiting = results.filter((r) => r.code === 'WAITING').length;
  const done = results.filter((r) => r.ok).length;

  useEffect(() => {
    if (state.results === undefined) return;
    const settled = new Set(state.results.filter((r) => r.code !== 'WAITING').map((r) => r.entry));
    setTicked((t) => new Set([...t].filter((k) => !settled.has(k))));
    const queued = step === 'publish' ? state.results.filter((r) => r.ok).map((r) => r.entry) : [];
    if (queued.length > 0) router.replace(`${base}&watch=${queued.join(',')}`, { scroll: false });
    else router.refresh();
    // Only a new result moves the page on.
  }, [state]);

  return (
    // A press before hydration is a plain submit: POST keeps the code out of the address.
    <form
      method="post"
      onSubmit={(e) => {
        e.preventDefault();
        if (running || chosen.length === 0) return;
        const form = e.currentTarget;
        const data = new FormData(form);
        setSent(chosen);
        startTransition(() => run(data));
        const code = form.elements.namedItem('code');
        if (code instanceof HTMLInputElement) code.value = '';
      }}
    >
      {running || state.error === undefined ? null : (
        <p role="alert" className="qo-error">
          {Object.hasOwn(m.errors, state.error) ? m.errors[state.error] : m.failed}
        </p>
      )}
      <div role="status">
        {running ? <p>{m.batch.running}</p> : null}
        {running || state.results === undefined ? null : (
          <p>
            {m.batch.done}: {done}. {m.batch.failed}: {results.length - done - waiting}. {m.batch.left}: {sent.length - results.length + waiting}.
          </p>
        )}
      </div>
      {results.length === 0 ? null : (
        <details open={done < results.length}>
          <summary>{m.batch.results}</summary>
          <ul>
            {results.map((r) => {
              const e = sent.find((x) => keyOf(x) === r.entry);
              return (
                <li key={r.entry} className={r.ok ? 'qo-ok' : r.code === 'WAITING' ? undefined : 'qo-error'}>
                  <Link href={`/content/items/${r.entry.slice(0, 26)}`}>{e === undefined ? r.entry : entryTitle(e)}</Link>
                  {e === undefined ? null : ` (${e.locales.map((l) => m.locales[l]).join(', ')})`}: {r.ok ? m.batch.ok : batchReason(m, r.code, r.missing, step)}
                  {r.ok || r.ref === undefined ? null : (
                    <>
                      {' '}
                      {m.auditRef} <code>{r.ref}</code>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        </details>
      )}

      {rows.length === 0 ? (
        <p>{m.batch.empty}</p>
      ) : (
        <ScrollTable label={m.batch.caption}>
        <table className="qo-table">
          <caption>{m.batch.caption}</caption>
          <thead>
            <tr>
              {step === undefined ? null : (
                <th scope="col">
                  <input
                    type="checkbox"
                    aria-label={m.batch.tickAll}
                    checked={open.length > 0 && chosen.length === open.length}
                    disabled={running || open.length === 0}
                    onChange={(e) => setTicked(new Set(e.target.checked ? open.map(keyOf) : []))}
                  />
                </th>
              )}
              <th scope="col">{m.title}</th>
              <th scope="col">{m.batch.type}</th>
              <th scope="col">{m.locale}</th>
              <th scope="col">{m.version}</th>
              <th scope="col">{m.state}</th>
              <th scope="col">{m.author}</th>
              <th scope="col">{m.batch.check}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((e) => {
              const key = keyOf(e);
              const [href, check] = checkLink(e, course, m);
              const name = `${entryTitle(e)}, ${e.locales.map((l) => m.locales[l]).join(', ')}, ${m.version} ${e.version}`;
              return (
                <tr key={key}>
                  {step === undefined ? null : (
                    <td>
                      <input
                        type="checkbox"
                        name="entry"
                        value={key}
                        aria-label={name}
                        checked={ticked.has(key) && !isRunning(e)}
                        disabled={running || isRunning(e)}
                        onChange={(x) => {
                          const next = new Set(ticked);
                          if (x.target.checked) next.add(key);
                          else next.delete(key);
                          setTicked(next);
                        }}
                      />
                    </td>
                  )}
                  <th scope="row">
                    <Link href={`/content/items/${e.itemId}`}>{entryTitle(e)}</Link>
                  </th>
                  <td>{m.batch.types[e.itemType] ?? e.itemType}</td>
                  <td>{e.locales.map((l) => m.locales[l]).join(', ')}</td>
                  <td>{e.version}</td>
                  <td>
                    {stateOf(e) === undefined ? m.states[e.state] ?? e.state : <StateBadge state={stateOf(e) as NonNullable<ReturnType<typeof stateOf>>} p={p} />}
                    {e.publishJob === undefined ? null : <span className={e.publishJob.status === 'failed' ? 'qo-error' : 'qa-muted'}> {publishText(m, e.publishJob)}</span>}
                  </td>
                  <td>{e.authorId === undefined ? null : <code>{e.authorId}</code>}</td>
                  <td>
                    <Link href={href}>
                      {check}
                      <span className="qo-sr">: {name}</span>
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        </ScrollTable>
      )}

      {step === undefined || rows.length === 0 ? null : (
        <>
          <input type="hidden" name="step" value={step} />
          <p id="batch-hint">{m.batch.hints[step]}</p>
          <div className="qp-bulkbar">
          {step === 'submit' ? null : (
            <label>
              {m.code}
              <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required />
            </label>
          )}
          <button type="submit" aria-disabled={running || chosen.length === 0} aria-describedby="batch-hint">
            {m[step]} ({chosen.length})
          </button>
          </div>
        </>
      )}
    </form>
  );
}
