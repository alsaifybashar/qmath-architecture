import { describe, expect, it } from 'vitest';
import { toCatalog, toExercise, toLesson, toOutline } from './catalog.js';
import { parseProgressUpdate } from './progress.js';

describe('toExercise', () => {
  it('drops options that are not plain strings, so an answer flag cannot ride along', () => {
    const exercise = toExercise({ exercise_id: 'e', body: { type: 'MC', stem: 's', options: [{ text: 'a', correct: true }] } });
    expect(exercise).toEqual({ exerciseId: 'e', type: 'MC', stem: 's' });
  });

  it('tells the size of a matrix, and never the rule or the typical errors', () => {
    const body = { type: 'symbolic', stem: 's', answerRule: { kind: 'basis' }, typicalErrors: [{ answer: '1|2' }] };
    expect(toExercise({ exercise_id: 'e', body: { ...body, grid: { rows: 2, cols: 1, kind: 'basis' } } })).toEqual({ exerciseId: 'e', type: 'symbolic', stem: 's', grid: { rows: 2, cols: 1 } });
    expect(toExercise({ exercise_id: 'e', body: { ...body, grid: { rows: 2 } } })).not.toHaveProperty('grid');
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
      { course_id: 'c1', slug: '01jtestc0vrse', title: 'Envariabelanalys', premium: false, topics: [] },
      { course_id: 'c2', slug: 'linear-algebra', title: null, premium: true, topics: [] },
    ];
    expect(toCatalog('sv', rows).courses.map((c) => c.title)).toEqual(['Envariabelanalys', 'Linear algebra']);
    expect(toOutline('sv', { id: 'c1', slug: '01jtestc0vrse', title: 'Envariabelanalys', chapters: [] }, []).title).toBe('Envariabelanalys');
    expect(toOutline('sv', { id: 'c2', slug: 'linear-algebra', title: null, chapters: [] }, []).title).toBe('Linear algebra');
  });
});

describe('toCatalog', () => {
  it('passes on which topics have an exercise to practise', () => {
    const topics = [{ topicId: 't1', title: 'Limits', hasExercises: true }, { topicId: 't2', title: 'Series', hasExercises: false }];
    expect(toCatalog('en', [{ course_id: 'c', slug: 'c', title: 'Course', premium: false, topics }]).courses[0]?.topics).toEqual(topics);
  });
});

describe('course chapters', () => {
  const chapters = [
    { title: { en: 'Limits', sv: 'Gränsvärden' }, lessonIds: ['l3', 'l1'] },
    { title: { en: 'Empty', sv: 'Tomt' }, lessonIds: ['draft'] },
    { title: { en: 'Series', sv: 'Serier' }, lessonIds: ['l2'] },
  ];
  const rows = ['l1', 'l2', 'l3', 'l4'].map((id) => ({ lesson_id: id, premium: false, body: { title: id } }));
  const shape = (locale: 'en' | 'sv') =>
    toOutline(locale, { id: 'c', slug: 'c', title: 'Course', chapters }, rows).chapters.map((c) => [c.chapterId, c.title, c.lessons.map((l) => l.lessonId)]);

  it('come in course order and in the locale, with lessons in lesson order and the lessons outside them last', () => {
    expect(shape('sv')).toEqual([['c-1', 'Gränsvärden', ['l1', 'l3']], ['c-3', 'Serier', ['l2']], ['c', 'Course', ['l4']]]);
    expect(shape('en').map((c) => c[1])).toEqual(['Limits', 'Series', 'Course']);
  });

  it('win over a chapter in the lesson body, which still groups lessons outside them', () => {
    const inBody = rows.map((r) => ({ ...r, body: { title: r.lesson_id, chapter: { id: 'ch1', title: 'Basics' } } }));
    const outline = toOutline('en', { id: 'c', slug: 'c', title: 'Course', chapters }, inBody);
    expect(outline.chapters.map((c) => [c.title, c.lessons.length])).toEqual([['Limits', 2], ['Series', 1], ['Basics', 1]]);
  });
});

describe('toLesson / toOutline on malformed bodies', () => {
  it('falls back to empty text rather than throwing', () => {
    const lesson = toLesson({ lesson_id: 'l', course_id: 'c', premium: false, topic_ids: [], version: 1, body: null });
    expect(lesson).toEqual({ lessonId: 'l', courseId: 'c', version: 1, title: '', body: '' });
    const outline = toOutline('sv', { id: 'c', slug: 'a-b', title: null, chapters: [] }, [{ lesson_id: 'l', premium: false, body: 'x' }]);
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
