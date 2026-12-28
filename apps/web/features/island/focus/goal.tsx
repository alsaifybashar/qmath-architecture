'use client';

import { useState } from 'react';
import type { Island } from '../layout';
import type { IslandMessages } from '../messages';
import { Choices } from './choices';
import { saveGoal } from './store';

const GOALS = [20, 40, 70] as const;

export function DailyGoal({ island, m }: { island: Island; m: IslandMessages }) {
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<boolean>();

  async function choose(goal: Island['dailyGoal']) {
    if (goal === island.dailyGoal) return;
    setBusy(true);
    setSaved(undefined);
    setSaved(await saveGoal(goal));
    setBusy(false);
  }

  return (
    <section className="qm-card qm-focus" aria-labelledby="qm-goal">
      <h2 id="qm-goal">{m.goalHeading}</h2>
      <Choices label={m.goalHeading} values={GOALS} chosen={island.dailyGoal} unit="XP" name={m.goalXp} busy={busy} onChoose={(goal) => void choose(goal)} />
      {/* The island takes its goal with the first XP of the week. */}
      <p className="qm-focus-note">{island.xp === 0 ? m.goalNoteNow : m.goalNote}</p>
      <div role="status">{saved === undefined ? null : <p>{saved ? m.goalSaved : m.goalFailed}</p>}</div>
    </section>
  );
}
