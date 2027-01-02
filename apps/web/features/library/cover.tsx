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

/** The drawing of the subject, unless the book has one of its own. */
export const Cover = ({ subject, art = ART[subject] }: { subject: Subject; art?: ArtName }) => (
  <span className="qm-book-cover">
    <CourseArt name={art} />
  </span>
);
