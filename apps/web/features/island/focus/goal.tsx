'use client';

import { useState } from 'react';
import type { Island } from '../layout';
import type { IslandMessages } from '../messages';
import { Choices } from './choices';
import { saveGoal } from './store';

const GOALS = [20, 40, 70] as const;

/** Held by the page: the block moves when the page gets narrow or wide, and it starts again where it lands. */
export function useGoalState() {
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<boolean>();
  const [open, setOpen] = useState(false);
  return { busy, setBusy, saved, setSaved, open, setOpen };
}

/** The XP of today, and the goal for a day. The XP counts to the goal that this island has. */
export function DailyGoal({ island, m, className, state }: { island: Island; m: IslandMessages; /** The look of the block: on glass or on the page. */ className: string; state: ReturnType<typeof useGoalState> }) {
  const { busy, setBusy, saved, setSaved, open, setOpen } = state;

  async function choose(goal: Island['dailyGoal']) {
    if (goal === island.dailyGoal) return;
    setBusy(true);
    setSaved(undefined);
    setSaved(await saveGoal(goal));
    setBusy(false);
  }

  return (
    <section className={`${className} qm-focus qm-focus-goal`} aria-labelledby="qm-goal">
      <h2 id="qm-goal">{m.today}</h2>
      <p>
        <span className="qm-number">{island.today.xp}</span> <span>{m.ofGoal(island.xpPerLevel)}</span>
      </p>
      <progress value={Math.min(island.today.xp, island.xpPerLevel)} max={island.xpPerLevel} aria-label={m.today} />
      {/* Chosen once in a while, so it does not take room on the first screen. */}
      <details open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary>
          {m.goalHeading}: {island.dailyGoal} XP
        </summary>
        <Choices label={m.goalHeading} values={GOALS} chosen={island.dailyGoal} unit="XP" busy={busy} onChoose={(goal) => void choose(goal)} />
        {/* The island takes its goal with the first XP of the week. */}
        <p className="qm-focus-note">{island.xp === 0 ? m.goalNoteNow : m.goalNote}</p>
        <div role="status">{saved === undefined ? null : <p>{saved ? m.goalSaved : m.goalFailed}</p>}</div>
      </details>
    </section>
  );
}
