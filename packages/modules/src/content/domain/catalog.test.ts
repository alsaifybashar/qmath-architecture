import { describe, expect, it } from 'vitest';
import { toCatalog, toExercise, toLesson, toOutline } from './catalog.js';
import { parseProgressUpdate } from './progress.js';

describe('toExercise', () => {
  it('drops options that are not plain strings, so an answer flag cannot ride along', () => {
    const exercise = toExercise({ exercise_id: 'e', body: { type: 'MC', stem: 's', options: [{ text: 'a', correct: true }] } });
    expect(exercise).toEqual({ exerciseId: 'e', type: 'MC', stem: 's' });
  });
});

describe('toLesson', () => {
  it('serves the markdown the admin CMS saved as the lesson text', () => {
    const lesson = toLesson({ lesson_id: 'l', course_id: 'c', premium: false, topic_ids: [], version: 2, body: { title: 'T', markdown: '# Hej' } });
    expect(lesson.body).toBe('# Hej');
  });
});

describe('course title', () => {
  it('is the stored title, and the slug in words only when there is none', () => {
    const rows = [
      { course_id: 'c1', slug: '01jtestc0vrse', title: 'Envariabelanalys', premium: false },
      { course_id: 'c2', slug: 'linear-algebra', title: null, premium: true },
    ];
    expect(toCatalog('sv', rows).courses.map((c) => c.title)).toEqual(['Envariabelanalys', 'Linear algebra']);
    expect(toOutline({ id: 'c1', slug: '01jtestc0vrse', title: 'Envariabelanalys' }, []).title).toBe('Envariabelanalys');
    expect(toOutline({ id: 'c2', slug: 'linear-algebra', title: null }, []).title).toBe('Linear algebra');
  });
});

describe('toLesson / toOutline on malformed bodies', () => {
  it('falls back to empty text rather than throwing', () => {
    const lesson = toLesson({ lesson_id: 'l', course_id: 'c', premium: false, topic_ids: [], version: 1, body: null });
    expect(lesson).toEqual({ lessonId: 'l', courseId: 'c', version: 1, title: '', body: '' });
    const outline = toOutline({ id: 'c', slug: 'a-b', title: null }, [{ lesson_id: 'l', premium: false, body: 'x' }]);
    expect(outline.chapters[0]).toEqual({ chapterId: 'c', title: 'A b', lessons: [{ lessonId: 'l', title: '', premium: false }] });
  });
});

describe('parseProgressUpdate', () => {
  it('defaults timeSpentSec to 0', () => {
    expect(parseProgressUpdate({ status: 'started' })).toEqual({ status: 'started', timeSpentSec: 0, lastSection: undefined });
  });

  it('lists every violation', () => {
    expect.assertions(1);
    try {
      parseProgressUpdate({ status: 'x', timeSpentSec: 1.5, extra: true });
    } catch (error) {
      expect((error as { extra: { errors: unknown[] } }).extra.errors).toHaveLength(3);
    }
  });
});
