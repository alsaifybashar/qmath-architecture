import { expect, it, vi } from 'vitest';

it('never probes `new Function`, which the CSP of the console reports', async () => {
  const probe = vi.fn(Function);
  vi.stubGlobal('Function', probe);
  try {
    const { answerRuleErrors } = await import('./index.js');
    expect(answerRuleErrors({ type: 'symbolic', answer_key: '1|2', options: null, variables: null, symbolic_form: null, tolerance: null, units: null, answer_rule: { kind: 'basis' }, typical_errors: [{ answer: '2|1', feedback: { en: 'a', sv: 'a' } }] })).toEqual([]);
    expect(probe).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});
