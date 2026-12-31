import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { importText } from './import-messages';
import { planImport } from './import-plan';

vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('./actions', () => ({ importFile: vi.fn() }));
vi.mock('./import.css', () => ({}));
const { FilePlan } = await import('./import');
const { cmsMessages } = await import('./messages');
const m = await cmsMessages();

const file = (...fields: string[]) => ['=== Exam question ===', 'Type: symbolic', 'Topics: Aa / Ae', 'Question (sv): Vad?', 'Question (en): What?', ...fields, 'Solution (sv): Så.', 'Solution (en): So.'].join('\n');
const render = (text: string) => {
  const [planned] = planImport([{ name: 'a.txt', text }], { chapters: [], topics: [], lessons: [] }, m);
  if (!planned) throw new Error('no plan');
  return renderToStaticMarkup(<FilePlan planned={planned} refusal={[]} verdict="ready" m={m} t={importText('en')} />);
};

describe('the plan of a file', () => {
  it('shows a matrix key as maths with its rule, and the typical errors with their texts', () => {
    const html = render(file('Answer rule: matrix', 'Answer key: 1;2|3;4', 'Typical error 1: 1;3|2;4', 'Typical error 1 (sv): Se på $x$', 'Typical error 1 (en): Look at $x$'));
    expect(html.match(/<mtable/g)).toHaveLength(2);
    expect(html).toContain('Answer rule: matrix');
    expect(html).toContain('Typical errors: 1');
    expect(html).toMatch(/Look at[\s\S]*Se på/);
    expect(html).not.toContain('Look at this');
  });

  it('opens with a warning, beside the plan, for a constant without a rule', () => {
    const html = render(file('Answer key: x^2 + C'));
    expect(html).toMatch(/^<details open=""/);
    expect(html).toMatch(/Look at this[\s\S]*Line 6, Exam question 1, Answer key:<\/strong> The answer key has a constant C/);
    expect(html).toContain('<code>x^2 + C</code>');
  });
});
