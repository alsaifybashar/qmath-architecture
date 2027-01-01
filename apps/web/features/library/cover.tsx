import type { Subject } from './books';

const VECTORS = 'M20 125L80 60M20 125L50 40M20 125L95 105';
const CURVE = 'M8 120C35 120 40 45 62 45S85 90 112 30M25 62L108 30';
const WAVE = 'M0 90Q15 40 30 90T60 90T90 90T120 90M0 110Q30 60 60 110T120 110';
const ART: Record<Subject, string> = {
  'linear-algebra': VECTORS,
  calculus: CURVE,
  'differential-equations': WAVE,
  analysis: CURVE,
  'numerical-analysis': CURVE,
  'probability-statistics': 'M20 125V100M40 125V70M60 125V45M80 125V68M100 125V102',
  'abstract-algebra': 'M60 51A34 34 0 1 0 60.1 51ZL89 102H31Z',
  physics: WAVE,
  electromagnetics: 'M15 60h20M50 60h20M85 60h20M15 85h20M50 85h20M85 85h20M15 110h20M50 110h20M85 110h20',
};

export const Cover = ({ subject }: { subject: Subject }) => (
  <svg viewBox="0 0 120 160" aria-hidden="true" className="qm-book-cover">
    <path d={ART[subject]} />
  </svg>
);
