import { describe, expect, it } from 'vitest';
import { blocked, lessonChecks, questionChecks, scanMath, templateChecks, type Check } from './editor-checks';

const level = (checks: Check[], id: string) => checks.find((c) => c.id === id)?.level;
const lesson = (over: Partial<Parameters<typeof lessonChecks>[0]> = {}) =>
  lessonChecks({ body: 'Text $x^2$', widgets: '', changeNote: 'Fix', saved: ['en', 'sv'], locale: 'en', ...over });

describe('scanMath', () => {
  it('counts inline and display formulas', () => {
    expect(scanMath('A $x$ and $$y^2$$ and $a+b$.')).toEqual({ formulas: 3, plain: 0 });
  });
  it('treats prices, spaces inside the pair and a lone sign as plain text', () => {
    expect(scanMath('It costs $5 or $10.').plain).toBeGreaterThan(0);
    expect(scanMath('A $ x $ here').formulas).toBe(0);
    expect(scanMath('lone $ sign').plain).toBe(1);
    expect(scanMath('$$')).toEqual({ formulas: 0, plain: 1 });
  });
  it('ignores an escaped dollar and code', () => {
    expect(scanMath('Price \\$5 and `$a` and ```\n$b\n```')).toEqual({ formulas: 0, plain: 0 });
  });
});

describe('lessonChecks', () => {
  it('passes a complete lesson', () => {
    const checks = lesson();
    expect(blocked(checks)).toBe(false);
    expect(checks.find((c) => c.id === 'formulas')?.n).toBe(1);
    expect(level(checks, 'bothLangs')).toBe('ok');
  });
  it('blocks an empty body and bad widgets', () => {
    expect(level(lesson({ body: '  ' }), 'body')).toBe('bad');
    expect(level(lesson({ widgets: '{oops' }), 'widgets')).toBe('bad');
    expect(blocked(lesson({ widgets: '[1]' }))).toBe(true);
  });
  it('flags a widget point without a widget', () => {
    const c = lesson({ body: 'x\n\n{{widget:1}}', widgets: '[{"type":"a"}]' }).find((x) => x.id === 'widgetRefs');
    expect(c).toMatchObject({ level: 'bad', n: 1 });
  });
  it('warns about the other language, stray dollars, open blocks and a missing note', () => {
    const c = lesson({ saved: ['en'], body: 'Costs $5\n\n:::question Why?\nBecause', changeNote: '' });
    expect(c.find((x) => x.id === 'bothLangs')).toMatchObject({ level: 'warn', langs: ['sv'] });
    expect(level(c, 'plainDollar')).toBe('warn');
    expect(level(c, 'blocks')).toBe('warn');
    expect(level(c, 'changeNote')).toBe('warn');
    expect(blocked(c)).toBe(false);
  });
  it('accepts a closed question block', () => {
    expect(level(lesson({ body: ':::question Why?\nBecause\n:::' }), 'blocks')).toBe('ok');
    expect(level(lesson({ body: ':::Question Why?\nBecause\n:::' }), 'blocks')).toBe('warn');
  });
});

const q = { type: 'numeric', stemEn: 'Double {{a}}', stemSv: 'Dubbla {{a}}', answerKey: '2*a', rule: '', options: '', tolerance: '0.01', solutionEn: '$2a$', solutionSv: '$2a$' };

describe('questionChecks', () => {
  it('passes a complete question', () => {
    expect(blocked(questionChecks(q))).toBe(false);
    expect(level(questionChecks(q), 'solution')).toBe('ok');
  });
  it('names the language without a stem or a solution', () => {
    const c = questionChecks({ ...q, stemSv: '', solutionEn: ' ' });
    expect(c.find((x) => x.id === 'stem')).toMatchObject({ level: 'bad', langs: ['sv'] });
    expect(c.find((x) => x.id === 'solution')).toMatchObject({ level: 'warn', langs: ['en'] });
  });
  it('needs an answer key, two options for mc, and warns without tolerance', () => {
    expect(level(questionChecks({ ...q, answerKey: '' }), 'answerKey')).toBe('bad');
    expect(questionChecks({ ...q, type: 'mc', options: 'only one\n\n' }).find((x) => x.id === 'options')).toMatchObject({ level: 'bad', n: 1 });
    expect(level(questionChecks({ ...q, tolerance: '' }), 'tolerance')).toBe('warn');
    expect(questionChecks({ ...q, type: 'tf' }).some((x) => x.id === 'tolerance')).toBe(false);
  });
  it('warns about a constant in the key without an answer rule', () => {
    const warns = (answerKey: string, rule = '') => questionChecks({ ...q, type: 'symbolic', answerKey, rule }).some((x) => x.id === 'constant' && x.level === 'warn');
    for (const key of ['x^2 + C', 'x^2+C', 'C + x', 'x - C']) expect(warns(key)).toBe(true);
    for (const key of ['x^2', 'C*x + 1', 'x + Cos', 'sin(x + C)']) expect(warns(key)).toBe(false);
    expect(warns('x^2 + C', 'antiderivative x')).toBe(false);
  });
});

describe('templateChecks', () => {
  const t = { titleEn: 'Exam', titleSv: 'Prov', questionCount: '10', types: ['mc'], topicIds: ['t1'] };
  it('passes a complete template', () => expect(blocked(templateChecks(t))).toBe(false));
  it('refuses a missing title, no type and a count that is not a whole number', () => {
    expect(templateChecks({ ...t, titleEn: '' }).find((x) => x.id === 'title')).toMatchObject({ level: 'bad', langs: ['en'] });
    expect(level(templateChecks({ ...t, types: [] }), 'types')).toBe('bad');
    expect(level(templateChecks({ ...t, questionCount: '2.5' }), 'count')).toBe('bad');
    expect(level(templateChecks({ ...t, questionCount: '0' }), 'count')).toBe('bad');
    expect(level(templateChecks({ ...t, topicIds: [] }), 'topics')).toBe('warn');
  });
});
