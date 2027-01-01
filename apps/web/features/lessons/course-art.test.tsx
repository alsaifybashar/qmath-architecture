import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { artFor } from './course-art';
import { CourseGroups } from './views';

describe('artFor', () => {
  it('follows the title in both languages', () => {
    expect(artFor('a', 'Linear Algebra')).toBe('vectors');
    expect(artFor('a', 'Linjär algebra')).toBe('vectors');
    expect(artFor('a', 'Multivariable Calculus')).toBe('surface');
  });

  it('gives a course with an unknown title the same drawing every time', () => {
    expect(artFor('01ABC', 'TATA99')).toBe(artFor('01ABC', 'TATA99'));
  });
});

describe('CourseGroups', () => {
  const courses = [
    { courseId: 'a', title: 'Linear Algebra', premium: false },
    { courseId: 'b', title: 'Calculus', premium: false },
    { courseId: 'c', title: 'Probability', premium: false },
  ];
  const html = (counts: Map<string, { done: number; total: number }>) =>
    renderToStaticMarkup(<CourseGroups locale="en" courses={courses} counts={counts} premium={false} />);

  it('puts only started, unfinished courses under Continue learning', () => {
    const page = html(new Map([['a', { done: 1, total: 4 }], ['b', { done: 4, total: 4 }]]));
    const [first, second] = page.split('</section>');
    expect(first).toContain('Continue learning');
    expect(first).toContain('Linear Algebra');
    expect(first).not.toContain('Calculus');
    expect(second).toContain('Calculus');
    expect(second).toContain('Probability');
  });

  it('shows one group when nothing is started', () => {
    expect(html(new Map())).not.toContain('Continue learning');
  });
});
