'use client';

import { useEffect, useState, type RefObject } from 'react';
import { isAvailable } from '../../components/shell/client-config';
import { useModuleStatuses } from '../../components/shell/module-status';
import type { Locale } from '../../i18n/config';
import { Contained } from '../exercises/contained';
import { knowStudent, loadIsland, useStudy } from '../island/focus/store';
import { IslandHero } from '../island/hero/hero';
import { LevelPanel } from '../island/hero/level-panel';
import { heroMessages } from '../island/hero/messages';
import { useHeld } from './use-held';

const RETRY_MS = 5_000;

/** The living island with the level and the way to it (ADR-0068). It keeps its place while it loads, and gives it up without gamification. */
export function IslandTop({ locale, owner, below, coursesShown }: { locale: Locale; owner: string | undefined; below: RefObject<HTMLElement | null>; coursesShown: boolean }) {
  const on = isAvailable(useModuleStatuses(), 'gamification');
  const { island, failure } = useStudy();
  // Stays once the place is gone, so that an island that comes after all does not push the cards down again.
  const [gaveUp, setGaveUp] = useState(false);
  if (failure === 'failed' && !island && !gaveUp) setGaveUp(true);
  useEffect(() => {
    knowStudent(owner);
    if (on) void loadIsland();
  }, [owner, on]);
  // Once more, quietly: the clock in the corner and the insights below read the same answer.
  useEffect(() => {
    if (!gaveUp || !on) return;
    const timer = setTimeout(() => void loadIsland(), RETRY_MS);
    return () => clearTimeout(timer);
  }, [gaveUp, on]);
  // The place goes away only when neither the pointer nor the focus is on what moves up.
  const gone = useHeld(!on || gaveUp, below);
  if (gone) return null;
  // It came while its place was still there.
  if (gaveUp && island) setGaveUp(false);
  return (
    <Contained fallback={null}>
      <div className="qm-dash-top">
        {island && on && !gaveUp ? (
          <IslandHero island={island} interactive={false} ready={coursesShown} locale={locale}>
            <div className="qm-dash-panels">
              <LevelPanel island={island} locale={locale} />
              <a className="qm-frost qm-dash-to" href={`/${locale}/island`}>
                {heroMessages(locale).toIsland} <span aria-hidden="true">→</span>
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
