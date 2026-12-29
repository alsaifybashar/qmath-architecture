import { StatusBadge, type BadgeTone } from '../../components/ui/ui';
import { STATES, type Counts, type PState } from './pipeline';
import type { PipelineMessages } from './pipeline-messages';

const TONE: Record<PState, BadgeTone> = { draft: 'neutral', review: 'warn', approved: 'neutral', publishing: 'info', failed: 'bad' };

export const StateBadge = ({ state, p }: { state: PState; p: PipelineMessages }) => <StatusBadge tone={TONE[state]}>{p.pipeline.states[state]}</StatusBadge>;

/** The counts in words, for the text beside a bar and for its label. */
export const countWords = (c: Counts, p: PipelineMessages): string =>
  p.pipeline.inWords(STATES.filter((s) => c[s] > 0).map((s) => `${c[s]} ${p.pipeline.states[s].toLowerCase()}`));

/** A segmented bar. The counts in words are beside it and in its label: the colours only repeat them. */
export function PipelineBar({ counts, label }: { counts: Counts; label: string }) {
  return (
    <div role="img" aria-label={label} className="qp-bar">
      {STATES.filter((s) => counts[s] > 0).map((s) => (
        <span key={s} className={`qp-seg qp-seg-${s}`} style={{ flex: `${counts[s]} 1 0` }} />
      ))}
    </div>
  );
}
