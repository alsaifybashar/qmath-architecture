'use client';

import { useEffect, useRef, useState } from 'react';
import { useKeepFocus } from './keep-focus';
import type { Layout } from './layout';
import type { IslandMessages } from './messages';
import type { IslandScene } from './scene';

interface Props {
  layout: Layout;
  /** The level of the week; `layout` can show an earlier one. */
  level: number;
  topics: readonly { topicId: string; title: string }[];
  chosen: string | undefined;
  onChoose: (topicId: string | undefined) => void;
  onLevel: (level: number) => void;
  /** There is no WebGL, its context is lost, or the scene did not load. */
  onBroken: () => void;
  m: IslandMessages;
}

/** The 3D island with its buttons. three.js loads here, after the page, and nowhere else in the app (ADR-0059). */
export function Stage({ layout, level, topics, chosen, onChoose, onLevel, onBroken, m }: Props) {
  const view = useRef<HTMLDivElement>(null);
  // Only the name of the chosen landmark: more of them would hide the island, and the list has all.
  const name = topics.find((t) => t.topicId === chosen);
  const labels = useRef<HTMLDivElement>(null);
  const keepFocus = useKeepFocus('qm-content');
  const [scene, setScene] = useState<IslandScene>();

  useEffect(() => {
    let live = true;
    let created: IslandScene | undefined;
    import('./scene')
      .then(({ createScene }) => {
        if (!live || !view.current || !labels.current) return;
        created = createScene({ view: view.current, labels: labels.current, onPick: onChoose, onLost: onBroken });
        setScene(created);
      })
      .catch(() => {
        if (live) onBroken();
      });
    return () => {
      live = false;
      created?.dispose();
    };
  }, [onChoose, onBroken]);

  useEffect(() => scene?.show(layout), [scene, layout]);
  useEffect(() => scene?.choose(chosen), [scene, chosen]);

  const shown = layout.level;
  const step = (to: number) => to >= 1 && to <= level && onLevel(to);
  const tools = [
    [m.turnLeft, '↺', () => scene?.turn(-0.4)],
    [m.turnRight, '↻', () => scene?.turn(0.4)],
    [m.zoomIn, '+', () => scene?.zoom(1.2)],
    [m.zoomOut, '−', () => scene?.zoom(1 / 1.2)],
  ] as const;
  return (
    <div ref={keepFocus} className="qm-island-scene">
      <div className="qm-island-stage">
        <div ref={view} className="qm-island-view" role="group" tabIndex={0} aria-label={m.scene} />
        {scene ? null : (
          <p role="status" className="qm-island-wait">
            {m.sceneLoading}
          </p>
        )}
        <div ref={labels} className="qm-island-labels">
          {name ? <span data-topic={name.topicId}>{name.title}</span> : null}
        </div>
        <div className="qm-island-tools">
          {tools.map(([label, sign, act]) => (
            <button key={label} type="button" aria-label={label} title={label} onClick={act}>
              <span aria-hidden="true">{sign}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="qm-island-steps">
        <button type="button" aria-label={m.earlierLevel} title={m.earlierLevel} aria-disabled={shown <= 1} onClick={() => step(shown - 1)}>
          <span aria-hidden="true">‹</span>
        </button>
        <span role="status">{shown === level ? m.levelNow(level) : m.levelEarlier(shown)}</span>
        <button type="button" aria-label={m.laterLevel} title={m.laterLevel} aria-disabled={shown >= level} onClick={() => step(shown + 1)}>
          <span aria-hidden="true">›</span>
        </button>
      </div>
    </div>
  );
}
