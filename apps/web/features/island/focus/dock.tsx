'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { useShown } from '../../../components/shell/module-status';
import type { Locale } from '../../../i18n/config';
import { formatClock } from '../../exams/clock';
import { Contained } from '../../exercises/contained';
import { islandMessages } from '../messages';
import './focus.css';
import { loadIsland, resultText, stopXp, useSecondsLeft, useStudy } from './store';

/**
 * In a corner of every page of the app: the clock of a running focus session, what it gave, and the XP after a right
 * answer. It lies over the page, so nothing moves, and stays empty while gamification is slow, down or off.
 */
export function FocusDock({ locale }: { locale: Locale }) {
  return useShown('gamification') ? (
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

  useEffect(() => {
    // Back in the tab: a session can have started or ended on another device.
    const refresh = () => {
      if (document.visibilityState !== 'visible') return;
      void loadIsland().then((r) => {
        if (!r.ok && r.problem.status === 401) stop();
      });
    };
    const stop = () => document.removeEventListener('visibilitychange', refresh);
    document.addEventListener('visibilitychange', refresh);
    refresh();
    return stop;
  }, []);
  useEffect(() => stopXp, [pathname]);

  return (
    <div className="qm-dock">
      <div role="status">
        {xp === undefined ? null : <p className="qm-dock-item">{xp === 'coming' ? m.xpComing : xp === 'none' ? m.xpNone : <strong>{m.xpGained(xp)}</strong>}</p>}
        {/* The island page says it in its own card. */}
        {result && pathname !== island ? <p className="qm-dock-item">{resultText(m, result)}</p> : null}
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
