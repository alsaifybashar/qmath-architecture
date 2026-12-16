import { describe, expect, it, vi } from 'vitest';
import { parseWidgets } from './widgets';

vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'accept-language': 'sv' }),
}));

const { cmsMessages, outcome } = await import('./messages');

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

describe('parseWidgets', () => {
  it('reads empty text as no widgets and a JSON array of objects as widgets', () => {
    expect(parseWidgets('  ')).toEqual([]);
    expect(parseWidgets('[{"type":"graph","fn":"x^2"}]')).toEqual([{ type: 'graph', fn: 'x^2' }]);
  });

  it.each(['{', '{"type":"graph"}', '[null]', '[[1]]', '["a"]', JSON.stringify(Array.from({ length: 51 }, () => ({})))])('refuses %s', (text) => {
    expect(parseWidgets(text)).toBeUndefined();
  });
});
