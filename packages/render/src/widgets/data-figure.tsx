'use client';

import { useMemo, useState } from 'react';
import { formatNumber, formatPoint, renderMessages, sayNumber, type RenderLocale } from '../messages.js';
import type { DataWidget } from './registry.js';
import type { Pair } from './compute.js';
import { Caption } from './caption.js';
import { gaps, groupsOf, onLine, toCentroids, unitAt } from './data.js';
import { describeData, digits, roomForData } from './describe.js';
import { through } from './linear.js';
import { Lines, Plane, Sides, type ArrowShape } from './plane.js';
import { Player, useStory } from './player.js';
import { LINE, Slider, StepSlider, Values } from './plot.js';
import { buttonOf, hasCome, keysOf, mix, mixPair, momentAt } from './story.js';

const GROUPS = ['qm-widget-vector', 'qm-widget-mark', 'qm-widget-shape'];
interface State {
  centers: readonly Pair[];
  line: Pair;
  degrees: number;
  /** How much of the way from each point to its center is drawn. */
  joined: number;
  /** How far the points have come on their way down to the line. */
  fallen: number;
}

/** Points in the plane with the centers of their clusters, a line fitted to them, or a direction along which they vary. */
export default function Data({ widget, locale }: { widget: DataWidget; locale: RenderLocale }) {
  const { points, range } = widget;
  const kind = widget.centers ? 'clusters' : widget.line ? 'line' : 'direction';
  const m = renderMessages(locale);
  const says = widget.story ?? [];
  const story = useStory(says.length);
  const first = useMemo(() => ({ centers: widget.centers ?? [], line: widget.line ?? ([0, 0] as Pair), degrees: widget.degrees ?? 0 }), [widget]);
  const keys = useMemo(
    () => keysOf<object, { centers: readonly Pair[]; line: Pair; degrees: number; join: boolean; drop: boolean }>({ ...first, join: false, drop: false }, widget.story ?? [], { join: false, drop: false }),
    [widget, first],
  );
  const [own, setOwn] = useState<State>({ ...first, joined: 1, fallen: 0 });
  const told = (): State => {
    const moment = momentAt(keys, story.at);
    const { from, to, part } = moment;
    const come = (flag: 'join' | 'drop') => (hasCome(keys, moment, flag) ? 1 : to[flag] ? part : 0);
    return {
      centers: to.centers.map((c, i) => mixPair(from.centers[i] ?? c, c, part)),
      line: mixPair(from.line, to.line, part),
      degrees: Math.round(mix(from.degrees, to.degrees, part)),
      joined: come('join'),
      fallen: keys.some((key) => key.drop) ? come('drop') : 0,
    };
  };
  const now = story.isTold ? told() : own;
  const { centers, line, degrees, joined, fallen } = now;
  /** What the student changes starts from what they see. */
  const take = (next: Partial<State>) => {
    if (story.isTold) story.leave();
    setOwn({ ...now, joined: 1, ...next });
  };
  const groups = groupsOf(points, centers);
  const feet = onLine(points, degrees);
  const places = kind === 'direction' ? points.map((p, i) => mixPair(p, feet[i] ?? p, fallen)) : points;
  const classOf = (i: number) => (kind === 'clusters' && joined === 1 ? GROUPS[groups[i] ?? 0] : undefined);
  const text = (format: typeof formatNumber) => describeData({ kind, points, ...now, isJoined: joined === 1 }, locale, format);
  const said = story.heard(text(sayNumber));
  const steepest = Math.max(3, ...keys.map((key) => Math.ceil(Math.abs(key.line[1]))));
  const highest = Math.max(range, ...keys.map((key) => Math.ceil(Math.abs(key.line[0]))));
  const along: Pair = kind === 'line' ? [1, line[1]] : unitAt(degrees);
  const named = (name: string, at: Pair, className?: string): ArrowShape => ({ name, from: at, to: at, className });
  const arrows: ArrowShape[] =
    kind === 'clusters'
      ? [...points.map((p, i) => named(`v${digits(i + 1)}`, p, classOf(i))), ...centers.map((c, i) => named(`c${digits(i + 1)}`, c, GROUPS[i]))]
      : kind === 'direction'
        ? [{ name: 'u', to: along, className: 'qm-widget-vector' }]
        : [];
  return (
    <figure className="qm-widget">
      <p>{widget.intro?.[locale] ?? m.dataOf[kind]}</p>
      <Sides
        picture={
          <Plane
            extent={range}
            locale={locale}
            label={`${m.pointsSaid(points.map((p, i) => `${kind === 'clusters' ? `v${digits(i + 1)} = ` : ''}${formatPoint(p, locale, sayNumber)}`).join(', '))} ${said}`}
            hint={m.moveCenters}
            arrows={arrows}
            handles={centers.map((at, i) => ({ name: `c${digits(i + 1)}`, label: m.center(`c${digits(i + 1)}`), at, onMove: (to) => take({ centers: centers.map((c, j) => (i === j ? to : c)) }) }))}
          >
            {(svg) => {
              const path = (all: readonly Pair[]) => all.map((p) => svg(p).join(',')).join(' ');
              return (
                <>
                  {kind === 'line'
                    ? gaps(points, line).map((gap, i) => {
                        const [x, y] = points[i] ?? [0, 0];
                        // On the side of the point where the line goes away from it.
                        const aside = x + (gap > 0 === line[1] >= 0 ? -1 : 1) * Math.abs(gap);
                        return <polygon key={i} points={path([[x, y], [x, y - gap], [aside, y - gap], [aside, y]])} fill="currentColor" fillOpacity={0.2} stroke="currentColor" className="qm-widget-mark" />;
                      })
                    : null}
                  {kind === 'clusters' ? null : (
                    <g className="qm-widget-shape" strokeWidth={2.5}>
                      <Lines segments={[through(kind === 'line' ? [0, line[0]] : [0, 0], along, range)]} svg={svg} />
                    </g>
                  )}
                  {points.map((p, i) => {
                    const end = kind === 'clusters' ? mixPair(p, centers[groups[i] ?? 0] ?? p, joined) : kind === 'direction' ? feet[i] : undefined;
                    return end ? <polyline key={i} points={path([p, end])} {...LINE} strokeWidth={2} strokeDasharray="6 4" className={kind === 'clusters' ? GROUPS[groups[i] ?? 0] : undefined} /> : null;
                  })}
                  {(kind === 'direction' ? feet : []).map((p, i) => (
                    <circle key={i} cx={svg(p)[0]} cy={svg(p)[1]} r={6} fill="currentColor" className="qm-widget-shape" />
                  ))}
                  {places.map((p, i) => (
                    <circle key={i} cx={svg(p)[0]} cy={svg(p)[1]} r={8} fill="currentColor" className={classOf(i)} />
                  ))}
                </>
              );
            }}
          </Plane>
        }
        result={
          <>
            <Values seen={text(formatNumber)} said={said} room={roomForData(kind, points, centers.length, locale)} />
            {kind === 'clusters' ? (
              <p className="qm-widget-control">
                <button type="button" className={buttonOf(widget)} onClick={() => take({ centers: toCentroids(points, centers) })}>
                  {m.toCentroids}
                </button>
              </p>
            ) : null}
          </>
        }
      >
        {says.length === 0 ? null : <Player story={story} says={says.map(({ say }) => say)} said={said} locale={locale} />}
        {kind === 'clusters' ? null : (
          <div className="qm-widget-sliders">
            {kind === 'line' ? (
              [['b', highest], ['m', steepest]].map(([name, limit], i) => (
                <Slider key={name} name={String(name)} locale={locale} min={-Number(limit)} max={Number(limit)} value={line[i] ?? 0} onChange={(value) => take({ line: i === 0 ? [value, line[1]] : [line[0], value] })} />
              ))
            ) : (
              <StepSlider name={m.rotate} text={`${degrees}°`} room="180°" min={0} max={180} step={1} value={degrees} onChange={(value) => take({ degrees: value })} />
            )}
          </div>
        )}
      </Sides>
      <Caption text={widget.caption} />
    </figure>
  );
}
