'use client';

import { useEffect, useState } from 'react';
import { isAvailable } from '../../components/shell/client-config';
import { useModuleStatuses } from '../../components/shell/module-status';
import type { Locale } from '../../i18n/config';
import { Contained } from '../exercises/contained';
import { knowStudent, loadIsland, useStudy } from '../island/focus/store';
import { IslandHero } from '../island/hero/hero';
import { LevelPanel } from '../island/hero/level-panel';
import { islandMessages } from '../island/messages';

const RETRY_MS = 5_000;

/** The living island with the level and the way to it (ADR-0068). It keeps its place while it loads, and gives it up without gamification. */
export function IslandTop({ locale, owner }: { locale: Locale; owner: string | undefined }) {
  const m = islandMessages(locale);
  const on = isAvailable(useModuleStatuses(), 'gamification');
  const { island, failure } = useStudy();
  // Stays, so that an island that comes after all does not push the cards down again.
  const [gaveUp, setGaveUp] = useState(false);
  if (failure === 'failed' && !island && !gaveUp) setGaveUp(true);
  useEffect(() => {
    knowStudent(owner);
    if (on) void loadIsland();
  }, [owner, on]);
  // Once more, quietly: the insights below show the XP of the week from the same answer.
  useEffect(() => {
    if (!gaveUp || !on) return;
    const timer = setTimeout(() => void loadIsland(), RETRY_MS);
    return () => clearTimeout(timer);
  }, [gaveUp, on]);
  if (!on || gaveUp) return null;
  return (
    <Contained fallback={null}>
      <div className="qm-dash-top">
        {island ? (
          <IslandHero island={island} interactive={false} locale={locale}>
            <div className="qm-dash-panels">
              <LevelPanel island={island} locale={locale} />
              <a className="qm-frost qm-dash-to" href={`/${locale}/island`}>
                {m.toIsland} <span aria-hidden="true">→</span>
              </a>
            </div>
          </IslandHero>
        ) : (
          <div className="qm-dash-sky" />
        )}
      </div>
    </Contained>
  );
}
