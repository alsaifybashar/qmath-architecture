'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { useShown } from '../../../components/shell/module-status';
import type { Locale } from '../../../i18n/config';
import { formatClock } from '../../exams/clock';
import { Contained } from '../../exercises/contained';
import { islandMessages } from '../messages';
import './focus.css';
import { closeResult, loadIsland, reopenStudy, resultText, stopXp, useSecondsLeft, useStudy } from './store';

/**
 * In a corner of every page of the app: the clock of a running focus session, what it gave, and the XP after a right
 * answer. It lies over the page, so nothing moves, and stays empty while gamification is slow, down or off. Not on the
 * island page, which has the clock and the result in its own card.
 */
export function FocusDock({ locale }: { locale: Locale }) {
  const shown = useShown('gamification');
  // Outside the gate: a change of student in another tab is noticed also with gamification off or in maintenance.
  useEffect(() => {
    const back = () => {
      if (document.visibilityState === 'visible') void reopenStudy(shown);
    };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, [shown]);
  return shown ? (
    <Contained fallback={null}>
      <Dock locale={locale} />
    </Contained>
  ) : null;
}

function Dock({ locale }: { locale: Locale }) {
  const m = islandMessages(locale);
  const pathname = usePathname();
  const { session, result, xp } = useStudy();
  const left = useSecondsLeft(session);
  const island = `/${locale}/island`;
  const told = result && resultText(m, result);

  useEffect(() => void loadIsland(), []);
  useEffect(() => stopXp, [pathname]);

  if (pathname === island) return null;
  return (
    <div className="qm-dock">
      <div role="status">
        {xp === undefined ? null : <p className="qm-dock-item">{xp === 'coming' ? m.xpComing : xp === 'none' ? m.xpNone : <strong>{m.xpGained(xp)}</strong>}</p>}
      </div>
      <div className={told ? 'qm-dock-item qm-dock-result' : undefined}>
        <p role="status">{told}</p>
        {told ? (
          <button
            type="button"
            aria-label={m.close}
            onClick={() => {
              closeResult();
              document.getElementById('qm-content')?.focus({ preventScroll: true });
            }}
          >
            <span aria-hidden="true">×</span>
          </button>
        ) : null}
      </div>
      {left ? (
        <a href={island} className="qm-dock-item qm-dock-clock">
          {m.focusClock}{' '}
          <strong role="timer">{formatClock(left)}</strong>
        </a>
      ) : null}
    </div>
  );
}
