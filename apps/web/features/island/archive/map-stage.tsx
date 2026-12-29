'use client';

import { useEffect, useRef, useState } from 'react';
import { useKeepFocus } from '../keep-focus';
import { weekNumber } from '../layout';
import type { IslandMessages } from '../messages';
import type { MapScene } from './map-scene';
import type { ArchiveMessages } from './messages';
import type { IslandSummary } from './weeks';

interface Props {
  islands: readonly IslandSummary[];
  onPick: (weekStart: string) => void;
  onEnd: () => void;
  /** There is no WebGL, its context is lost, or the scene did not load. */
  onBroken: () => void;
  m: IslandMessages;
  a: ArchiveMessages;
}

/** The sea with the finished islands. three.js loads here, after the page. The callbacks must stay the same. */
export function MapStage({ islands, onPick, onEnd, onBroken, m, a }: Props) {
  const view = useRef<HTMLDivElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  const keepFocus = useKeepFocus('qm-content');
  const [scene, setScene] = useState<MapScene>();

  useEffect(() => {
    let live = true;
    let created: MapScene | undefined;
    import('./map-scene')
      .then(({ createMapScene }) => {
        if (!live || !view.current || !labels.current) return;
        created = createMapScene({ view: view.current, labels: labels.current, onPick, onEnd, onLost: onBroken });
        setScene(created);
      })
      .catch(() => {
        if (live) onBroken();
      });
    return () => {
      live = false;
      created?.dispose();
    };
  }, [onPick, onEnd, onBroken]);

  useEffect(() => scene?.show(islands), [scene, islands]);

  return (
    <div ref={keepFocus} className="qm-island-stage">
      <div ref={view} className="qm-island-view" role="group" tabIndex={0} aria-label={a.map} />
      {scene ? null : (
        <p role="status" className="qm-island-wait">
          {m.sceneLoading}
        </p>
      )}
      <div ref={labels} className="qm-island-labels qm-map-labels" aria-hidden="true">
        {scene ? islands.map(({ weekStart }) => <span key={weekStart} data-week={weekStart}>{a.shortWeek(weekNumber(weekStart))}</span>) : null}
      </div>
      <div className="qm-island-tools">
        {([[a.older, '‹', 2], [a.newer, '›', -2]] as const).map(([label, sign, columns]) => (
          <button key={label} type="button" aria-label={label} title={label} onClick={() => scene?.move(columns)}>
            <span aria-hidden="true">{sign}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
