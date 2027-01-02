import type { ArtName } from '../lessons/course-art';
import type { Subject } from './books';

export interface ComingBook {
  /** The ID the book will have in the index: once it is there, this card goes. */
  id: string;
  title: string;
  authors: string[];
  subject: Subject;
  art: ArtName;
}

/**
 * The books of docs/plans/library/next-books.md, all in English. Active Calculus, multivariable, is not here: its licence is not confirmed.
 * The statistics book has a title of ours, as the plan asks: its own name may not be used.
 */
export const COMING: readonly ComingBook[] = [
  { id: 'hefferon-linear-algebra', title: 'Linear Algebra', authors: ['Jim Hefferon'], subject: 'linear-algebra', art: 'ellipse' },
  { id: 'active-calculus', title: 'Active Calculus', authors: ['Matthew Boelkins'], subject: 'calculus', art: 'curve' },
  { id: 'corral-vector-calculus', title: 'Vector Calculus', authors: ['Michael Corral'], subject: 'calculus', art: 'surface' },
  { id: 'lebl-diffy-qs', title: 'Notes on Diffy Qs', authors: ['Jiří Lebl'], subject: 'differential-equations', art: 'slope' },
  { id: 'lebl-basic-analysis', title: 'Basic Analysis', authors: ['Jiří Lebl'], subject: 'analysis', art: 'limit' },
  { id: 'brin-numerical-analysis', title: 'Tea Time Numerical Analysis', authors: ['Leon Q. Brin'], subject: 'numerical-analysis', art: 'newton' },
  { id: 'grinstead-snell-probability', title: 'Introduction to Probability', authors: ['Charles M. Grinstead', 'J. Laurie Snell'], subject: 'probability-statistics', art: 'dice' },
  { id: 'introductory-statistics', title: 'Introductory Statistics', authors: ['David Diez', 'Mine Çetinkaya-Rundel', 'Christopher Barr'], subject: 'probability-statistics', art: 'scatter' },
  { id: 'judson-abstract-algebra', title: 'Abstract Algebra: Theory and Applications', authors: ['Thomas W. Judson'], subject: 'abstract-algebra', art: 'symmetry' },
  { id: 'introductory-physics', title: 'Introductory Physics: Building Models to Describe Our World', authors: ['Ryan D. Martin', 'Emma Neary', 'Joshua Rinaldo', 'Olivia Woodman'], subject: 'physics', art: 'pendulum' },
  { id: 'ellingson-electromagnetics-1', title: 'Electromagnetics, Volume 1', authors: ['Steven W. Ellingson'], subject: 'electromagnetics', art: 'dipole' },
  { id: 'ellingson-electromagnetics-2', title: 'Electromagnetics, Volume 2', authors: ['Steven W. Ellingson'], subject: 'electromagnetics', art: 'wave' },
];
