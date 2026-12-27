import { describe, expect, it, vi } from 'vitest';
import { parseWidgets } from './widgets';

vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'accept-language': 'sv' }),
}));

const { cmsMessages, missingText, outcome } = await import('./messages');

describe('cms outcome', () => {
  it('maps known codes, falls back to a generic failure, ignores unknown or inherited keys', async () => {
    const m = await cmsMessages();
    expect(m.publish).toBe('Publicera');
    expect(outcome(m, { done: 'publish' })).toEqual({ text: m.done['publish'], error: false });
    expect(outcome(m, { error: 'CODE_REJECTED' })?.text).toBe(m.errors['CODE_REJECTED']);
    expect(outcome(m, { error: 'toString' })).toEqual({ text: m.failed, error: true });
    expect(outcome(m, { done: 'constructor' })).toBeUndefined();
    expect(outcome(m, {})).toBeUndefined();
  });
});

describe('missingText', () => {
  it('names each missing part of a refused publish, and drops unknown or inherited names', async () => {
    const m = await cmsMessages();
    expect(missingText(m, 'solution.en,solution.sv')).toEqual(['en lösning på engelska', 'en lösning på svenska']);
    expect(missingText(m, 'answerKey,toString,<b>')).toEqual(['ett facit']);
    expect(missingText(m, undefined)).toEqual([]);
    expect(missingText(m, 'title.sv')).toEqual(['en titel på svenska']);
    expect(missingText(m, 'emptyToleranceAndUnits')).toEqual(['tomma fält för tolerans och enheter (en symbolisk fråga kan inte ha dem)']);
    expect(missingText(m, 'variables,examOnly')).toEqual([expect.stringMatching(/^slumptal som fungerar/), expect.stringMatching(/^att bara vara en tentafråga/)]);
  });
});

describe('parseWidgets', () => {
  it('reads empty text as no widgets and a JSON array of objects as widgets', () => {
    expect(parseWidgets('  ')).toEqual([]);
    expect(parseWidgets('[{"type":"graph","fn":"x^2"}]')).toEqual([{ type: 'graph', fn: 'x^2' }]);
  });

  it.each(['{', '{"type":"graph"}', '[null]', '[[1]]', '["a"]', JSON.stringify(Array.from({ length: 51 }, () => ({})))])('refuses %s', (text) => {
    expect(parseWidgets(text)).toBeUndefined();
  });
});
