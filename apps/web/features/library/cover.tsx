import { CourseArt, type ArtName } from '../lessons/course-art';
import type { Subject } from './books';

const ART: Record<Subject, ArtName> = {
  'linear-algebra': 'vectors',
  calculus: 'curve',
  'differential-equations': 'slope',
  analysis: 'limit',
  'numerical-analysis': 'newton',
  'probability-statistics': 'dice',
  'abstract-algebra': 'symmetry',
  physics: 'pendulum',
  electromagnetics: 'dipole',
};

export const Cover = ({ subject }: { subject: Subject }) => (
  <span className="qm-book-cover">
    <CourseArt name={ART[subject]} />
  </span>
);
