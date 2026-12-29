import { describe, expect, it } from 'vitest';
import { progressOf, reasonText, selectPracticeItems, strengthsAndWeaknesses, studyHabits, type PastAnswers } from './learner.js';

describe('strengthsAndWeaknesses', () => {
  it('splits at 0.7 and 0.4, best and weakest first, five at most', () => {
    const topics = [0.9, 0.75, 0.5, 0.39, 0.1, 0.7].map((mastery, i) => ({ topicId: `T${i}`, mastery }));
    const { strengths, weaknesses } = strengthsAndWeaknesses(topics);
    expect(strengths.map((t) => t.mastery)).toEqual([0.9, 0.75, 0.7]);
    expect(weaknesses.map((t) => t.mastery)).toEqual([0.1, 0.39]);
    const many = Array.from({ length: 8 }, (_, i) => ({ topicId: `T${i}`, mastery: 0.9 }));
    expect(strengthsAndWeaknesses(many).strengths).toHaveLength(5);
  });
});

describe('studyHabits', () => {
  it('counts every day as active, untimed exercise-only days too, and the mean of timed sessions in minutes', () => {
    expect(studyHabits([{ sessions: 2, active_seconds: 1800 }, { sessions: 1, active_seconds: 900 }, { sessions: 0, active_seconds: 0 }])).toEqual({
      activeDaysLast30: 3,
      avgSessionMin: 15,
    });
    expect(studyHabits([])).toEqual({ activeDaysLast30: 0, avgSessionMin: 0 });
  });
});

describe('progressOf', () => {
  it('keeps a contract-shaped progress series and ignores anything else', () => {
    expect(progressOf({ progress: [{ date: '2026-12-01', mastery: 0.4, extra: 1 }] })).toEqual([{ date: '2026-12-01', mastery: 0.4 }]);
    expect(progressOf({ progress: [{ date: 'x', mastery: 2 }] })).toEqual([]);
    expect(progressOf(undefined)).toEqual([]);
  });
});

describe('reasonText', () => {
  it('falls back to a generic bilingual reason', () => {
    expect(reasonText('WEAK_TOPIC').sv).toContain('Öva');
    expect(reasonText('EARLIER_TOPIC')).toEqual({ en: 'Start here. Another topic you find hard builds on this one', sv: 'Börja här. Ett annat område som du har svårt för bygger på det här' });
    expect(reasonText('LESSON_FIRST').sv).toBe('Läs lektionen igen och öva sedan på det här området');
    expect(reasonText('SOMETHING_NEW')).toEqual({ en: 'Recommended for you', sv: 'Rekommenderat för dig' });
  });
});

describe('selectPracticeItems', () => {
  const item = (item_id: string, ...topic_ids: string[]) => ({ item_id, topic_ids });
  const course = { size: 50, focus: 'weak' } as const;
  const none = new Map<string, PastAnswers>();
  const fixed = () => 0;
  /** Attempted on `day` of December, or before the times were stored. */
  const past = (needsRepeat: boolean, day?: number): PastAnswers => ({ needsRepeat, lastAt: day === undefined ? null : new Date(Date.UTC(2026, 11, day)) });

  describe('the level of an exercise (LRN-60)', () => {
    const lv = (id: string, difficulty: 'easy' | 'medium' | 'hard' | null, ...topic_ids: string[]) => ({ item_id: id, topic_ids, difficulty });
    const three = [lv('A-hard', 'hard', 't1'), lv('B-none', null, 't1'), lv('C-easy', 'easy', 't1')];
    const pick = (m: number, misses = 0, size = 3) => selectPracticeItems(three, new Map([['t1', m]]), none, { size, focus: 'weak' }, fixed, [], new Map([['t1', misses]]));

    it('puts easy first below 0.4, medium (and no level) from 0.4 to 0.7, hard above 0.7', () => {
      expect(pick(0.39)).toEqual(['C-easy', 'B-none', 'A-hard']);
      expect(pick(0.4)[0]).toBe('B-none');
      expect(pick(0.7)[0]).toBe('B-none');
      expect(pick(0.71)).toEqual(['A-hard', 'B-none', 'C-easy']);
    });

    it('puts easy first after two misses in a row, however high the mastery', () => {
      expect(pick(0.9, 1)[0]).toBe('A-hard');
      expect(pick(0.9, 2)[0]).toBe('C-easy');
    });

    it('keeps the order of the topics and of the course: the level only orders within a topic', () => {
      const items = [lv('E1', 'hard', 't2'), lv('E2', 'hard', 't1'), lv('E3', 'easy', 't1'), lv('E4', 'easy', 't2'), lv('E5', 'easy', 't3')];
      const mastery = new Map([['t1', 0.3], ['t2', 0.2]]);
      // t2 is weaker so it leads, one exercise per topic in turn; t3 is not met and keeps the course order.
      expect(selectPracticeItems(items, mastery, none, course, fixed, ['E1', 'E2', 'E3', 'E4', 'E5'])).toEqual(['E4', 'E3', 'E1', 'E2', 'E5']);
      // Without a level the course order alone puts the hard ones first.
      expect(selectPracticeItems(items.map(({ item_id, topic_ids }) => ({ item_id, topic_ids })), mastery, none, course, fixed, ['E1', 'E2', 'E3', 'E4', 'E5'])).toEqual(['E1', 'E2', 'E4', 'E3', 'E5']);
    });

    it('orders a set on one topic by the level of that topic', () => {
      const set = { size: 3, focus: 'weak', topicId: 't1' } as const;
      expect(selectPracticeItems(three, new Map([['t1', 0.1]]), none, set, fixed)[0]).toBe('C-easy');
      expect(selectPracticeItems(three, new Map([['t1', 0.9]]), none, set, fixed)[0]).toBe('A-hard');
    });
  });

  describe('new exercises of a course', () => {
    // As the topic graph may return them: in no order.
    const items = [item('E9', 't3'), item('E2', 't1'), item('E5', 't2'), item('E1', 't1'), item('E4', 't2'), item('E3', 't1')];

    it('follow the course when the student has met no topic', () => {
      expect(selectPracticeItems(items, new Map(), none, course, fixed)).toEqual(['E1', 'E2', 'E3', 'E4', 'E5', 'E9']);
    });

    it('go on with the one met topic, then with the next topic of the course, not the last one', () => {
      const picked = selectPracticeItems(items, new Map([['t1', 0.69]]), new Map([['E1', past(false, 1)]]), course, fixed);
      expect(picked).toEqual(['E2', 'E3', 'E4', 'E5', 'E9', 'E1']);
    });

    it('follow the order of the course and not the IDs, for met and unmet topics, with exercises it does not name last by ID', () => {
      const order = ['E3', 'E9', 'E2', 'E4', 'GONE'];
      expect(selectPracticeItems(items, new Map(), none, course, fixed, order)).toEqual(['E3', 'E9', 'E2', 'E4', 'E1', 'E5']);
      expect(selectPracticeItems(items, new Map([['t1', 0.9], ['t2', 0.2]]), none, course, fixed, order)).toEqual(['E4', 'E3', 'E5', 'E2', 'E1', 'E9']);
    });

    it('take turns between two met topics, the weakest first, and go on with the longer one', () => {
      const mastery = new Map([['t1', 0.9], ['t2', 0.2]]);
      expect(selectPracticeItems(items, mastery, none, course, fixed)).toEqual(['E4', 'E1', 'E5', 'E2', 'E3', 'E9']);
    });

    it('cover five of seven met topics in a set of five, the weakest first', () => {
      const topics = [0.7, 0.1, 0.6, 0.2, 0.5, 0.3, 0.4];
      const mastery = new Map(topics.map((m, i) => [`t${i}`, m]));
      const seven = topics.flatMap((_, i) => [item(`A${i}`, `t${i}`), item(`B${i}`, `t${i}`)]);
      expect(selectPracticeItems(seven, mastery, none, { ...course, size: 5 }, fixed)).toEqual(['A1', 'A3', 'A5', 'A6', 'A4']);
      expect(selectPracticeItems(seven, mastery, none, course, fixed).slice(6, 9)).toEqual(['A0', 'B1', 'B3']);
    });

    it('wait with an exercise that also needs a topic the student has not met, or that has no topic', () => {
      const mixed = [item('E1', 't1', 'new'), item('E2'), item('E3', 't1')];
      expect(selectPracticeItems(mixed, new Map([['t1', 0.1]]), none, course, fixed)).toEqual(['E3', 'E1', 'E2']);
    });

    it('count an exercise with two met topics as one on the weakest', () => {
      const mastery = new Map([['t1', 0.9], ['t2', 0.2]]);
      const two = [item('E1', 't1', 't2'), item('E2', 't2'), item('E3', 't1')];
      expect(selectPracticeItems(two, mastery, none, course, fixed)).toEqual(['E1', 'E3', 'E2']);
    });
  });

  it('repeats what went wrong, then what has no time by the weakest topic, then the rest, the longest ago first', () => {
    const items = [item('A', 't1'), item('B', 't1'), item('C', 't1'), item('D', 't1'), item('E', 't1'), item('F', 't2'), item('N', 'new')];
    const mastery = new Map([['t1', 0.9], ['t2', 0.1]]);
    const attempted = new Map([
      ['A', past(false, 9)],
      ['B', past(false, 2)],
      ['C', past(true, 8)],
      ['D', past(true, 3)],
      ['E', past(false)],
      ['F', past(false)],
    ]);
    const order = ['N', 'D', 'C', 'F', 'E', 'B', 'A'];
    expect(selectPracticeItems(items, mastery, attempted, course, fixed)).toEqual(order);
    expect(selectPracticeItems(items, mastery, attempted, { ...course, topicId: 't1' }, fixed)).toEqual(order);
  });

  describe('on one topic', () => {
    const on = (topicId: string, mastery: [string, number][], focus: 'weak' | 'mixed' = 'weak') =>
      selectPracticeItems([item('I1', 'algebra', 'integrals'), item('A1', 'algebra'), item('N1', 'algebra', 'new'), item('A2', 'algebra', 'sets')], new Map(mastery), none, { ...course, topicId, focus }, fixed);

    it('takes the new exercises that also cover a weaker topic last', () => {
      expect(on('algebra', [['integrals', 0.1], ['algebra', 0.3], ['sets', 0.9]])).toEqual(['A1', 'N1', 'A2', 'I1']);
      // A topic never practised counts with the mastery that a first answer starts from.
      expect(on('algebra', [['integrals', 0.1], ['algebra', 0.35], ['sets', 0.9]])).toEqual(['A1', 'A2', 'I1', 'N1']);
      expect(on('algebra', [['integrals', 0.1], ['sets', 0.2]])).toEqual(['A1', 'N1', 'I1', 'A2']);
    });

    it('leaves a mixed set as it was', () => {
      expect(on('algebra', [['integrals', 0.1], ['algebra', 0.3], ['sets', 0.9]], 'mixed')[0]).toBe('I1');
    });
  });

  describe('with more new exercises than fit', () => {
    const items = Array.from({ length: 200 }, (_, i) => item(`E${String(i).padStart(3, '0')}`, 't1'));
    const ids = items.map((i) => i.item_id);
    const attempted = new Map([['E000', past(true, 1)]]);

    it.each([{}, { topicId: 't1' }])('ends with random ones from further on, and holds no repeat %o', (topic) => {
      const pick = () => selectPracticeItems(items, new Map(), attempted, { ...course, ...topic }, Math.random);
      const picked = pick();
      expect(new Set(picked).size).toBe(50);
      expect(picked).not.toContain('E000');
      if ('topicId' in topic) return;
      expect(picked.slice(0, 40)).toEqual(ids.slice(1, 41));
      expect(picked.slice(40).every((id) => id > 'E040')).toBe(true);
      expect(pick().slice(40)).not.toEqual(picked.slice(40));
    });

    it('keeps the order when they just fit, and in a set of fewer than ten', () => {
      expect(selectPracticeItems(items.slice(0, 51), new Map(), attempted, course, Math.random)).toEqual(ids.slice(1, 51));
      expect(selectPracticeItems(items, new Map(), attempted, { ...course, size: 9 }, Math.random)).toEqual(ids.slice(1, 10));
      expect(selectPracticeItems(items, new Map(), attempted, { ...course, size: 10 }, Math.random).slice(0, 8)).toEqual(ids.slice(1, 9));
    });
  });

  it('never picks more than exist', () => {
    expect(selectPracticeItems([], new Map(), none, course, fixed)).toEqual([]);
    expect(selectPracticeItems([item('E1', 't1')], new Map(), none, course, fixed)).toEqual(['E1']);
  });

  it('picks from 2000 attempted exercises the ones that went wrong', () => {
    const items = Array.from({ length: 2000 }, (_, i) => item(String(i).padStart(4, '0'), `t${i % 40}`));
    const attempted = new Map(items.map((i, n) => [i.item_id, past(n % 3 === 0, (n % 28) + 1)]));
    const picked = selectPracticeItems(items, new Map([['t1', 0.5]]), attempted, course, Math.random);
    expect(new Set(picked).size).toBe(50);
    expect(picked.every((id) => attempted.get(id)?.needsRepeat)).toBe(true);
  });

  describe('mixed focus', () => {
    const items = [item('A', 't1'), item('B', 't2'), item('C', 't3'), item('D', 't1', 't4')];
    const mastery = new Map([['t1', 0.9], ['t2', 0.1], ['t3', 0.5], ['t4', 0.2]]);
    const mixed = (size: number) => ({ size, focus: 'mixed' }) as const;

    it('takes half weakest and the rest at random, and never more than exist', () => {
      let n = 0;
      const seq = () => [0, 0, 0, 0, 0.9, 0.1][n++ % 6] ?? 0;
      expect(selectPracticeItems(items, mastery, none, mixed(3), seq)).toEqual(['B', 'D', 'A']);
      expect(selectPracticeItems(items, mastery, none, mixed(10), fixed)).toHaveLength(4);
    });

    it('puts items never attempted before all others in both halves', () => {
      const seen = (...ids: string[]) => new Map(ids.map((id) => [id, past(true, 1)]));
      expect(selectPracticeItems(items, mastery, seen('A', 'B', 'D'), mixed(4), fixed)).toEqual(['C', 'B', 'D', 'A']);
      let n = 0;
      const seq = () => [0, 0, 0, 0, 0.1, 0.9][n++ % 6] ?? 0;
      expect(selectPracticeItems(items, mastery, seen('A'), mixed(4), seq)).toEqual(['B', 'D', 'C', 'A']);
    });
  });
});
