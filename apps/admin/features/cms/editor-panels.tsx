import type { AdminComponents } from '@qmath/contracts/api';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { StatusBadge, type BadgeTone } from '../../components/ui/ui';
import type { Check, CheckLevel } from './editor-checks';
import type { EditorMessages } from './editor-messages';
import type { CmsMessages } from './messages';

type Version = AdminComponents['schemas']['CmsVersion'];

const TONE: Record<CheckLevel, BadgeTone> = { ok: 'good', warn: 'warn', bad: 'bad', info: 'info' };
const NAMES = { en: 'English', sv: 'Swedish' } as const;

/** A check as a sentence: `{n}` and `{langs}` filled in. */
export function checkText(em: EditorMessages, c: Check, names: Record<string, string>): string {
  const text = em.checks[c.id]?.[c.level] ?? c.id;
  return text.replace('{n}', String(c.n ?? 0)).replace('{langs}', (c.langs ?? []).map((l) => names[l] ?? NAMES[l]).join(', '));
}

/** What to fix before review: each line has an icon, a word and the sentence. */
export function ChecksPanel({ checks, em, names }: { checks: Check[]; em: EditorMessages; names: Record<string, string> }) {
  const blocked = checks.some((c) => c.level === 'bad');
  return (
    <section className="qe-card" aria-labelledby="qe-checks">
      <h2 id="qe-checks">{em.checksTitle}</h2>
      <ul className="qe-checks">
        {checks.map((c) => (
          <li key={`${c.id}-${c.level}`}>
            <StatusBadge tone={TONE[c.level]}>{em.checkLevel[c.level]}</StatusBadge>
            <span>{checkText(em, c, names)}</span>
          </li>
        ))}
      </ul>
      {blocked ? <p className="qa-muted">{em.blockedNote}</p> : null}
    </section>
  );
}

const STEPS = ['draft', 'review', 'approved', 'published'] as const;

/** draft → review → approved → published, with the current step marked by icon, word and `aria-current`. */
export function PathPanel({ state, em }: { state: string; em: EditorMessages }) {
  const at = (STEPS as readonly string[]).indexOf(state);
  return (
    <section className="qe-card" aria-labelledby="qe-path">
      <h2 id="qe-path">{em.pathTitle}</h2>
      <ol className="qe-path">
        {STEPS.map((s, i) => {
          const done = at > i || (at === i && s === 'published');
          const here = at === i && !done;
          return (
            <li key={s} data-step={done ? 'done' : here ? 'here' : 'next'} {...(here ? { 'aria-current': 'step' as const } : {})}>
              <span aria-hidden="true">{done ? '✓' : here ? '●' : '○'}</span>
              <span>{em.steps[s]}</span>
              <span className="qa-muted">{done ? em.stepDone : here ? em.stepHere : em.stepNext}</span>
            </li>
          );
        })}
      </ol>
      <p className="qa-muted">{em.pathFor[state] ?? ''}</p>
      <p className="qa-muted">{em.pathNote}</p>
    </section>
  );
}

/** The newest versions with a way to open each; the full table with the workflow buttons stays on the page. */
export function VersionList({ itemId, versions, publishedVersion, editor, em, m }: { itemId: string; versions: Version[]; publishedVersion?: number | undefined; editor: boolean; em: EditorMessages; m: CmsMessages }) {
  return (
    <section className="qe-card" aria-labelledby="qe-versions">
      <h2 id="qe-versions">{em.versionsTitle}</h2>
      {versions.length === 0 ? (
        <p>{em.versionsNone}</p>
      ) : (
        <ul className="qe-versions">
          {versions.slice(0, 6).map((v) => (
            <li key={`${v.version}-${v.locale}`}>
              <strong>
                {m.version} {v.version}
              </strong>{' '}
              <span>
                {m.locales[v.locale] ?? v.locale}, {m.states[v.state] ?? v.state}
                {v.version === publishedVersion ? ` (${em.published})` : ''}
              </span>
              <span className="qa-muted">{v.changeNote}</span>
              <span>
                {editor ? <Link href={`/content/items/${itemId}?from=${v.version}`}>{em.edit}</Link> : null}{' '}
                <Link href={`/content/items/${itemId}?preview=${v.version}`}>{em.preview}</Link>
              </span>
            </li>
          ))}
        </ul>
      )}
      <p>
        <a href="#qc-history">{em.versionsAll}</a>
      </p>
    </section>
  );
}

/** Title row of an item: crumb, title, state badge, saved note; `actions` on the right. */
export function ItemHead({ crumb, title, badge, note, actions }: { crumb: ReactNode; title: ReactNode; badge: ReactNode; note: ReactNode; actions?: ReactNode }) {
  return (
    <header className="qa-pagehead qe-head">
      <div>
        <p className="qa-crumb">{crumb}</p>
        <h1>{title}</h1>
        <p className="qe-meta">
          {badge}
          <span role="status">{note}</span>
        </p>
      </div>
      {actions === undefined ? null : <div className="qa-actions">{actions}</div>}
    </header>
  );
}

const TONE_OF_STATE: Record<string, BadgeTone> = { draft: 'neutral', review: 'warn', approved: 'info', published: 'good', unpublished: 'neutral' };
const ICON_WORD = (m: CmsMessages, state: string, version?: number) => `${m.states[state] ?? state}${version === undefined ? '' : `, ${m.version.toLowerCase()} ${version}`}`;

export function StateBadge({ state, version, m }: { state: string; version?: number | undefined; m: CmsMessages }) {
  return <StatusBadge tone={TONE_OF_STATE[state] ?? 'neutral'}>{ICON_WORD(m, state, version)}</StatusBadge>;
}
